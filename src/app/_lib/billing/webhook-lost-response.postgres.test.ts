import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { fakeDb, postgresDb, silentDbLogger, type FakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription, loadSubscription, saveSubscription, SubscriptionConflictError } from "./store";
import { handleBillingEvent, type BillingPublishDeps } from "./webhook";

/**
 * Issue #298: a conditional save commits and its answer is lost. The write is
 * stored, so the steps that follow it must still run, once. First against the
 * in-memory fake, then against the real adapter and its real retry policy with
 * a scripted PostgREST behind it.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

const SLUG = "acme-hvac";
const event = (type: BillingEvent["type"], extra: Record<string, unknown> = {}): BillingEvent =>
  ({ type, sessionId: "cs_live_1", tenantSlug: SLUG, tier: "foundation", test: false, occurredAt: new Date("2026-11-25T10:00:00.000Z"), providerEventId: "evt_lost1", ...extra }) as BillingEvent;

let unpublished: string[];
let disconnected: number;
let republished: number;
let siteStatus: "live" | "paused";
const deps = (): BillingPublishDeps => ({
  unpublish: (async (_slug: string, cause: string) => (unpublished.push(cause), "unpublished")) as never,
  disconnectGbp: (async () => void (disconnected += 1)) as never,
  republish: (async () => (republished += 1, { ok: true, publishedAt: "2026-11-25T10:00:00.000Z", ref: "v1" })) as never,
  store: { state: async () => ({ status: siteStatus }), latestEvent: async () => ({ result: "paused" }), logEvent: async () => undefined } as never,
  openTakedowns: async () => 0,
});
const ran = () => ({ unpublished, disconnected, republished });

const CASES = [
  { name: "cancel", event: event("subscription.canceled"), expected: { unpublished: ["canceled"], disconnected: 1, republished: 0 } },
  { name: "pause", event: event("subscription.updated", { paused: true }), expected: { unpublished: ["paused"], disconnected: 0, republished: 0 } },
  { name: "resume", event: event("subscription.updated", { paused: false }), expected: { unpublished: [], disconnected: 0, republished: 1 } },
];

beforeEach(() => {
  unpublished = [];
  disconnected = 0;
  republished = 0;
  siteStatus = "paused";
});

async function seedActive(): Promise<void> {
  const record = await loadSubscription(SLUG);
  await saveSubscription({ ...record, state: "active", live: true, tier: "foundation", activeSessionId: "cs_live_1" }, undefined, record);
}

describe("saved, response lost (fake db)", () => {
  let db: FakeDb;
  beforeEach(async () => {
    db = fakeDb();
    setStoreDbForTests(db);
    await ensureTenant(SLUG, db);
  });

  for (const mode of ["no_match", "error"] as const) {
    for (const c of CASES) {
      it(`${c.name} (${mode}): applied, and the steps run once, redelivery included`, async () => {
        await seedActive();
        db.loseNextSubscriptionWriteResponse(mode);
        expect((await handleBillingEvent(c.event, undefined, deps())).applied).toBe(true);
        expect((await handleBillingEvent(c.event, undefined, deps())).applied).toBe(false);
        expect(ran()).toEqual(c.expected);
      });
    }

    it(`first row (${mode}): the event is applied, not reported as already processed`, async () => {
      db.loseNextSubscriptionWriteResponse(mode);
      const first = await handleBillingEvent(event("subscription.updated"), undefined, deps());
      expect(first.applied).toBe(true);
      expect((await loadSubscription(SLUG)).processedEventKeys).toContain("stripe_event:evt_lost1");
    });

    it(`first row (${mode}): the store reports its own insert as written, and the copy can be saved again`, async () => {
      const record = await loadSubscription(SLUG);
      record.state = "claimed";
      record.ownerEmail = "owner@acme.test";
      db.loseNextSubscriptionWriteResponse(mode);
      await saveSubscription(record);
      record.tier = "growth";
      await saveSubscription(record);
      expect((await loadSubscription(SLUG)).tier).toBe("growth");
    });
  }

  it("a later writer lands before the re-read: our write still counts, and our stale copy cannot overwrite theirs", async () => {
    await seedActive();
    const mine = await loadSubscription(SLUG);
    mine.state = "past_due";
    db.loseNextSubscriptionWriteResponse("no_match", async () => {
      const theirs = await loadSubscription(SLUG);
      theirs.tier = "command";
      await saveSubscription(theirs);
    });
    await saveSubscription(mine);
    await expect(saveSubscription(mine)).rejects.toBeInstanceOf(SubscriptionConflictError);
    expect(await loadSubscription(SLUG)).toMatchObject({ state: "past_due", tier: "command" });
  });

  it("a save token is stored, kept by later writers, and never shown as a processed event", async () => {
    await seedActive();
    const first = (await db.subscriptions.getBySlug(SLUG))!.processedEventKeys.filter((k) => k.startsWith("save_token:"));
    expect(first).toHaveLength(1);
    await handleBillingEvent(event("payment.failed"), undefined, deps());
    expect((await db.subscriptions.getBySlug(SLUG))!.processedEventKeys).toEqual(expect.arrayContaining(first));
    expect((await loadSubscription(SLUG)).processedEventKeys).toEqual(["stripe_event:evt_lost1"]);
  });

  for (const c of CASES) {
    it(`${c.name}: saved, then every re-read fails: the delivery throws, and the redelivery finishes the steps once`, async () => {
      await seedActive();
      const read = db.subscriptions.getVersioned;
      db.loseNextSubscriptionWriteResponse("no_match", async () => {
        db.subscriptions.getVersioned = async () => {
          throw new Error("read failed");
        };
      });
      await expect(handleBillingEvent(c.event, undefined, deps())).rejects.toThrow("read failed");
      expect(ran()).toEqual({ unpublished: [], disconnected: 0, republished: 0 });
      db.subscriptions.getVersioned = read;
      expect((await handleBillingEvent(c.event, undefined, deps())).applied).toBe(false);
      await handleBillingEvent(c.event, undefined, deps());
      expect(ran()).toEqual(c.expected);
    });
  }
});

/** One tenant and at most one subscription row, answering as PostgREST does for the adapter's requests. */
function scriptedPostgrest() {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  let row: Record<string, unknown> | null = null;
  let loseNext: "POST" | "PATCH" | null = null;
  const writes: string[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/tenants")) return json({ id: tenantId });
    if (method === "GET") return json(row ? [{ ...row, tenants: { slug: SLUG } }] : []);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    let matched: boolean;
    if (method === "PATCH") matched = row !== null && url.searchParams.get("updated_at") === `eq.${String(row.updated_at)}`;
    else matched = row === null;
    if (matched) row = { ...row, tenant_id: tenantId, ...body };
    writes.push(`${method} ${matched ? 1 : 0}`);
    if (matched && loseNext === method) {
      loseNext = null;
      return new Response("", { status: 503 });
    }
    return json(matched ? [row] : []);
  }) as typeof fetch;
  return { fetchImpl, writes, lose: (method: "POST" | "PATCH") => void (loseNext = method) };
}

describe("saved, response lost (real adapter and retry policy, scripted PostgREST)", () => {
  let server: ReturnType<typeof scriptedPostgrest>;
  beforeEach(() => {
    server = scriptedPostgrest();
    const env = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
    setStoreDbForTests(postgresDb({ env, fetchImpl: server.fetchImpl, logger: silentDbLogger, sleep: async () => undefined }));
  });

  for (const c of CASES) {
    it(`${c.name}: the retried PATCH matches no row, and the steps still run once`, async () => {
      await seedActive();
      server.writes.length = 0;
      server.lose("PATCH");
      expect((await handleBillingEvent(c.event, undefined, deps())).applied).toBe(true);
      expect(server.writes.slice(0, 2)).toEqual(["PATCH 1", "PATCH 0"]);
      await handleBillingEvent(c.event, undefined, deps());
      expect(ran()).toEqual(c.expected);
    });
  }

  it("first row: the retried insert is ignored as a duplicate, and the event is still applied", async () => {
    server.lose("POST");
    expect((await handleBillingEvent(event("subscription.updated"), undefined, deps())).applied).toBe(true);
    expect(server.writes).toEqual(["POST 1", "POST 0"]);
    expect(await loadSubscription(SLUG)).toMatchObject({ ...emptySubscription(SLUG), live: true, processedEventKeys: ["stripe_event:evt_lost1"] });
  });
});
