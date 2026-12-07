import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0043 (issue #70) on a scratch cluster: tenant isolation of the
// bookings as an end user through the owns_tenant policy, the guard
// triggers, the atomic reschedule, and the real adapter (supabase-js over
// PostgREST) for book, reschedule, cancel and the landing cap. Skips loudly
// without a cluster.

const config = requireScratchOrAnnounceSkip("providers/db/command-service.pg.test.ts");

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const SLOT_1 = "aaaaaaaa-0000-4000-8000-000000000001";
const SLOT_2 = "aaaaaaaa-0000-4000-8000-000000000002";
const SLOT_3 = "aaaaaaaa-0000-4000-8000-000000000003";
const DAY = 24 * 60 * 60 * 1000;

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, org = "The North"): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

const slots = `insert into call_slots (id, starts_at, minutes, created_by) values
  ('${SLOT_1}', now() + interval '3 days', 30, 'ops:1'),
  ('${SLOT_2}', now() + interval '4 days', 30, 'ops:1'),
  ('${SLOT_3}', now() + interval '5 days', 30, 'ops:1');`;

const booking = (tenantId: string, slot: string) => `insert into call_bookings (tenant_id, slot_id, booked_by) values ('${tenantId}', '${slot}', 'owner:x');`;

describe.skipIf(!config)("scratch Postgres: command service (0043)", () => {
  const stack = useScratchStack(config);

  it("tenant isolation: no client role reads bookings, and the policy scopes each owner to their own tenant", async () => {
    const s = stack();
    await s.sqlAs(
      "postgres",
      `insert into organizations (name) values ('Org A'), ('Org B');
       insert into auth.users (id) values ('${USER_A}'), ('${USER_B}');
       insert into org_members (org_id, user_id, role) select id, '${USER_A}', 'owner' from organizations where name = 'Org A';
       insert into org_members (org_id, user_id, role) select id, '${USER_B}', 'owner' from organizations where name = 'Org B';`,
    );
    const a = await tenant(s, "alpha-roofing", "Org A");
    const b = await tenant(s, "bravo-roofing", "Org B");
    await s.sqlAs("service_role", slots);
    await s.sqlAs("service_role", booking(a, SLOT_1));
    await s.sqlAs("service_role", booking(b, SLOT_2));
    for (const role of ["authenticated", "anon"]) {
      for (const table of ["call_bookings", "call_slots", "quarterly_refreshes", "landing_pages", "command_contacts"]) {
        expect(await rejects(() => s.sqlAs(role, `set request.jwt.claim.sub = '${USER_A}';\nselect * from ${table};`))).toMatch(/permission denied/);
      }
    }
    // The policy itself, with a grant that exists only inside this transaction.
    for (const [user, own, other] of [
      [USER_A, a, b],
      [USER_B, b, a],
    ] as const) {
      await s.sqlAs(
        "postgres",
        `begin;
         grant select, insert on call_bookings to authenticated;
         set local role authenticated;
         set local request.jwt.claim.sub = '${user}';
         do $$ begin
           if (select count(*) from call_bookings) <> 1 then raise exception 'ISOLATION: saw % rows', (select count(*) from call_bookings); end if;
           if exists (select 1 from call_bookings where tenant_id = '${other}') then raise exception 'ISOLATION: saw the other tenant'; end if;
           if not exists (select 1 from call_bookings where tenant_id = '${own}') then raise exception 'ISOLATION: lost its own'; end if;
         end $$;
         rollback;`,
      );
    }
    expect(
      await rejects(() =>
        s.sqlAs(
          "postgres",
          `begin;
           grant select, insert on call_bookings to authenticated;
           set local role authenticated;
           set local request.jwt.claim.sub = '${USER_A}';
           ${booking(b, SLOT_3)}
           rollback;`,
        ),
      ),
    // Refused either way: call_bookings_guard reads call_slots (revoked by 0043) before the RLS check runs.
    ).toMatch(/row-level security|permission denied for table call_slots/);
  });

  it("one live booking per time and per tenant, a booked time is kept, and a failed reschedule keeps the booking", async () => {
    const s = stack();
    const a = await tenant(s, "alpha-roofing");
    const b = await tenant(s, "bravo-roofing");
    await s.sqlAs("service_role", slots);
    await s.sqlAs("service_role", booking(a, SLOT_1));
    expect(await rejects(() => s.sqlAs("service_role", booking(b, SLOT_1)))).toMatch(/call_bookings_one_per_slot/);
    expect(await rejects(() => s.sqlAs("service_role", booking(a, SLOT_2)))).toMatch(/call_bookings_one_per_tenant/);
    expect(await rejects(() => s.sqlAs("service_role", `update call_slots set withdrawn_at = now() where id = '${SLOT_1}';`))).toMatch(/cannot be withdrawn/);
    expect(await rejects(() => s.sqlAs("service_role", "delete from call_bookings;"))).toMatch(/permission denied/);
    await s.sqlAs("service_role", booking(b, SLOT_2));
    const move = (slot: string) =>
      `select reschedule_call_booking('${a}', (select id from call_bookings where tenant_id = '${a}' and canceled_at is null), '${slot}', 'owner', 'owner:x', now());`;
    expect(await rejects(() => s.sqlAs("service_role", move(SLOT_2)))).toMatch(/call_bookings_one_per_slot/);
    expect((await s.sql<{ n: number }>(`select count(*)::int as n from call_bookings where tenant_id = '${a}' and canceled_at is null`))[0]!.n).toBe(1);
    await s.sqlAs("service_role", move(SLOT_3));
    const rows = await s.sql<{ slot_id: string; canceled_by: string | null }>(`select slot_id, canceled_by from call_bookings where tenant_id = '${a}' order by booked_at`);
    expect(rows).toEqual([
      { slot_id: SLOT_1, canceled_by: "owner" },
      { slot_id: SLOT_3, canceled_by: null },
    ]);
    expect(await rejects(() => s.sqlAs("service_role", `update call_bookings set canceled_by = 'ops' where slot_id = '${SLOT_1}';`))).toMatch(/canceled once/);
  });

  it("the real adapter: book, reschedule, cancel, one open refresh, and the landing page path rule", async () => {
    const s = stack();
    await tenant(s, "alpha-roofing");
    await tenant(s, "bravo-roofing");
    const db = s.db;
    const now = new Date();
    const one = await db.commandService.addSlot({ startsAt: new Date(now.getTime() + 2 * DAY), minutes: 30, by: "ops:1", at: now });
    const two = await db.commandService.addSlot({ startsAt: new Date(now.getTime() + 3 * DAY), minutes: 45, by: "ops:1", at: now });
    const booked = await db.commandService.book("alpha-roofing", one.id, "owner:a", now);
    expect(booked.slug).toBe("alpha-roofing");
    await expect(db.commandService.book("bravo-roofing", one.id, "owner:b", now)).rejects.toMatchObject({ kind: "conflict" });
    expect(await db.commandService.bookingOf("bravo-roofing")).toBeNull();
    const moved = await db.commandService.reschedule("alpha-roofing", booked.id, two.id, "owner", "owner:a", now);
    expect(moved.minutes).toBe(45);
    expect((await db.commandService.listForOpsSlots(now)).map((x) => x.bookedSlug)).toEqual([null, "alpha-roofing"]);
    expect(await db.commandService.cancelBooking("bravo-roofing", moved.id, "ops", now)).toBe(false);
    expect(await db.commandService.cancelBooking("alpha-roofing", moved.id, "ops", now)).toBe(true);
    expect(await db.commandService.bookingOf("alpha-roofing")).toBeNull();
    await db.commandService.startRefresh("alpha-roofing", { seasonNote: "Spring: lead with gutter cleaning.", by: "ops:1", at: now });
    await expect(db.commandService.startRefresh("alpha-roofing", { seasonNote: "Again", by: "ops:1", at: now })).rejects.toMatchObject({ kind: "conflict" });
    await expect(
      db.commandService.addLandingPage("alpha-roofing", { path: "/about", serviceName: "Roof repair", areaName: "Holland", requestNote: "Spring ads", by: "ops:1", at: now }),
    ).rejects.toMatchObject({ kind: "invalid_request" });
    await db.commandService.addLandingPage("alpha-roofing", { path: "/go/roof-repair-holland", serviceName: "Roof repair", areaName: "Holland", requestNote: "Spring ads", by: "ops:1", at: now });
    expect(await db.commandService.listLandingPages("bravo-roofing")).toEqual([]);
  });
});
