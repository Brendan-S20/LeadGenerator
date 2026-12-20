import { describe, expect, it } from "vitest";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { handleCallNumberReleaseCron, isMissingTable } from "@/app/api/cron/call-number-release/handler";
import { mainAccountSlugs } from "./release-due-postgres";

/**
 * The release cron's read against migration 0049 on a scratch cluster, through
 * the real adapter and PostgREST, and the dropped-table case. Local scratch
 * only; nothing here touches a hosted project. Skips loudly without a cluster.
 */

const config = requireScratchOrAnnounceSkip("app/_lib/call-tracking/release-due-postgres.pg.test.ts");
const MAIN = `AC${"a".repeat(32)}`;
const SUB = `AC${"b".repeat(32)}`;
const ENV = { CRON_SECRET: "c".repeat(32), TWILIO_ACCOUNT_SID: MAIN };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

describe.skipIf(!config)("call number release read on scratch Postgres (migration 0049)", () => {
  const stack = useScratchStack(config);
  let n = 0;
  async function number(slug: string, account: string, opts: { released?: boolean; source?: "site" | "gbp" } = {}) {
    n += 1;
    const sid = `PN${n.toString(16).padStart(32, "0")}`;
    const e164 = `+1616555${String(1000 + n)}`;
    await stack().sqlAs(
      "postgres",
      `insert into tracking_numbers (tenant_id, source, e164, provider_sid, provider_account, forward_to, released_at)
       select id, '${opts.source ?? "site"}', '${e164}', '${sid}', '${account}', '+16165550199', ${opts.released ? "now() + interval '1 minute'" : "null"} from tenants where slug = '${slug}'`,
    );
  }
  async function tenant(slug: string) {
    await stack().sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
  }
  const helpers = () => pgHelpersOf(stack().db)!;
  const routeDeps = (live = false) => ({
    env: ENV,
    live,
    backend: () => "postgres",
    slugs: (m: string) => mainAccountSlugs(helpers(), m),
    subscription: async (s: string) => ({ state: s === "gone" ? "canceled" : "active", canceledAt: s === "gone" ? "2026-10-01T00:00:00Z" : null }) as never,
    release: async () => {
      throw new Error("must not release while off");
    },
    graceDays: 30,
    now: () => new Date("2026-12-20T12:00:00Z"),
    log: () => {},
  });

  it("returns slugs of live main-account numbers only, one per tenant", async () => {
    for (const s of ["gone", "kept", "subonly", "releasedonly"]) await tenant(s);
    await number("gone", MAIN);
    await number("gone", MAIN, { source: "gbp" });
    await number("kept", MAIN);
    await number("subonly", SUB);
    await number("releasedonly", MAIN, { released: true });
    expect(await mainAccountSlugs(helpers(), MAIN)).toEqual(["gone", "kept"]);
  });

  it("the cron counts what is due against real rows and changes nothing", async () => {
    for (const s of ["gone", "kept"]) await tenant(s);
    await number("gone", MAIN);
    await number("kept", MAIN);
    const before = await stack().sql("select id, released_at from tracking_numbers order by id");
    const res = await handleCallNumberReleaseCron(AUTH, routeDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ran", live: false, candidates: 2, due: 1, released: 0, failed: 0 });
    expect(await stack().sql("select id, released_at from tracking_numbers order by id")).toEqual(before);
  });

  it("with no numbers it answers ran with zeros", async () => {
    expect(await (await handleCallNumberReleaseCron(AUTH, routeDeps())).json()).toEqual({ status: "ran", live: false, candidates: 0, due: 0, released: 0, failed: 0 });
  });

  it("with table 0049 missing (local scratch only), the read fails with the code the cron excuses, and the cron answers 200 no_table", async () => {
    await stack().sqlAs("postgres", "drop table call_log; drop table tracking_numbers");
    let err: unknown;
    for (let i = 0; i < 20 && !isMissingTable(err); i++) {
      err = await mainAccountSlugs(helpers(), MAIN).then(() => undefined, (e: unknown) => e);
      if (!isMissingTable(err)) await new Promise((r) => setTimeout(r, 250));
    }
    expect(isMissingTable(err), `got ${String(err)}`).toBe(true);
    const res = await handleCallNumberReleaseCron(AUTH, routeDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "no_table" });
  });
});
