import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * `GET /api/cron/unnotified` over HTTP (B3; INV-8 amendment 2026-09-27c, O4 and
 * O5). The bearer secret is its only gate and fails closed; the middleware
 * never rewrites `/api/`; `vercel.json` schedules it at least every 6 hours.
 * Files mode, rooted at a temp directory. These are gate tests and do not get
 * skipped.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET } from "./route";
import { TAKEDOWN_ALERT_INTERVAL_HOURS } from "@/app/_lib/ops/unnotified-alert";
import { config as middlewareConfig } from "@/middleware";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { setOrderStoreForTests } from "@/app/_lib/shop/orders-wiring";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { memoryOrderStore } from "@/lib/providers/db/shop-orders";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { requestSite } from "@/app/_lib/sites/generate";
import { saveProspect } from "@/app/_lib/sites/store";

const SECRET = "c".repeat(40);
const KEYS = ["CRON_SECRET", "OPS_ALERT_TO", "NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_PHOTOS_DIR", "NORTHLIGHT_OUTBOX_DIR"] as const;
const saved: Record<string, string | undefined> = {};
let dir: string;

function get(authorization?: string): NextRequest {
  return new NextRequest("http://localhost/api/cron/unnotified", {
    method: "GET",
    headers: { host: "customerready.app", ...(authorization === undefined ? {} : { authorization }) },
  });
}

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "northlight-cron-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_PHOTOS_DIR = join(dir, "photos");
  process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "outbox");
  process.env.CRON_SECRET = SECRET;
  process.env.OPS_ALERT_TO = "alerts@thenorth.example";
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("the bearer gate, first, failing closed", () => {
  it("no header, a wrong secret, or another scheme is the plain 404 with no body detail", async () => {
    for (const header of [undefined, "Bearer wrong", `bearer ${SECRET}`, `Basic ${SECRET}`, SECRET]) {
      const res = await GET(get(header));
      expect(res.status, String(header)).toBe(404);
      expect(await res.text()).not.toMatch(/status|count/);
    }
  });

  it("CRON_SECRET unset or blank refuses every call, even one that sends an empty bearer", async () => {
    for (const value of [undefined, "", "  "]) {
      if (value === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = value;
      for (const header of ["Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) {
        expect((await GET(get(header))).status).toBe(404);
      }
    }
  });

  it("a refused call reads nothing: a store that would fail the check is never reached", async () => {
    // A prospects root that is a file makes the check fail (500) if it runs.
    const file = join(dir, "not-a-dir");
    writeFileSync(file, "x");
    process.env.NORTHLIGHT_PROSPECTS_DIR = file;
    expect((await GET(get("Bearer wrong"))).status).toBe(404);
    expect((await GET(get(`Bearer ${SECRET}`))).status).toBe(500);
  });

  it("the right secret runs both checks: nothing late is a 200 with the status words only", async () => {
    const res = await GET(get(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "none_late", ownerLedger: { status: "none_late" }, takedowns: { status: "none_late" } });
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("the route is reached as itself, on a schedule of at least every 6 hours", () => {
  it("the middleware matcher never runs on /api/cron (no host rewrite, no tenant gate)", () => {
    const [pattern] = middlewareConfig.matcher;
    const matcher = new RegExp(`^${pattern}$`);
    expect(matcher.test("/api/cron/unnotified")).toBe(false);
    // The matcher is not vacuous: an ops page and a tenant page do go through it.
    expect(matcher.test("/ops")).toBe(true);
    expect(matcher.test("/")).toBe(true);
  });

  it("vercel.json schedules this path every 6 hours (O4)", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    // ll2 added the daily leads purge beside it; this path's own entry is unchanged.
    expect(vercel.crons).toContainEqual({ path: "/api/cron/unnotified", schedule: "0 */6 * * *" });
    expect(vercel.crons.filter((c) => c.path === "/api/cron/unnotified")).toHaveLength(1);
    // Issue #41: the take-down alert's once-per-request window is this interval, so the two cannot drift apart.
    expect(vercel.crons.find((c) => c.path === "/api/cron/unnotified")!.schedule).toBe(`0 */${TAKEDOWN_ALERT_INTERVAL_HOURS} * * *`);
  });
});

describe("GP5 over HTTP: a late unfinished owner-photo version sends the alert", () => {
  const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
  const SLUG = "alpha-roofing";
  // Generates a real site on the files store: well past the 5 s default under load. Explicit, never skipped.
  const SLOW = 120_000;

  /** A served site whose version placed an owner photo `hoursAgo` hours ago and no action_log row names it. */
  async function lateUnfinishedVersion(hoursAgo: number): Promise<void> {
    const roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
    const proofFile = join(VANDENBERG, "proof.json");
    await saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
    setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const outcome = await requestSite(SLUG, { roots, stockPort: null, ownerPhotos: null, timeoutMs: 60_000 });
    if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
    const siteDir = join(roots.sitesRoot, SLUG);
    const inputs = JSON.parse(readFileSync(join(siteDir, "inputs.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(join(siteDir, "inputs.json"), JSON.stringify({ ...inputs, ownerChange: { added: ["m-crew-1"], removed: [] } }), "utf8");
    const generation = JSON.parse(readFileSync(join(siteDir, "generation.json"), "utf8")) as Record<string, unknown>;
    const finishedAt = new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
    writeFileSync(join(siteDir, "generation.json"), JSON.stringify({ ...generation, finishedAt }, null, 2), "utf8");
  }

  const outbox = () => {
    try {
      return readdirSync(join(dir, "outbox")).map((f) => JSON.parse(readFileSync(join(dir, "outbox", f), "utf8")) as Record<string, unknown>);
    } catch {
      return [];
    }
  };

  it(
    "40 hours unlogged: 200, one ops_alert to OPS_ALERT_TO naming the slug and version ref, no address or photo id; the body names neither",
    async () => {
      await lateUnfinishedVersion(40);
      const res = await GET(get(`Bearer ${SECRET}`));
      const body = await res.text();
      expect(res.status).toBe(200);
      expect(JSON.parse(body)).toEqual({ status: "none_late", ownerLedger: { status: "sent", count: 1 }, takedowns: { status: "none_late" } });
      expect(body).not.toContain(SLUG);
      const mails = outbox();
      expect(mails).toHaveLength(1);
      expect(mails[0]).toMatchObject({ to: "alerts@thenorth.example", replyTo: null, template: "ops_alert" });
      const data = mails[0]!.data as { kind: string; count: number; oldestAgeHours: number; versions: Array<Record<string, unknown>> };
      expect(data).toMatchObject({ kind: "owner_ledger_unfinished", thresholdHours: 36, count: 1 });
      expect(data.oldestAgeHours).toBeGreaterThanOrEqual(39);
      expect(data.versions).toHaveLength(1);
      expect(Object.keys(data.versions[0]!).sort()).toEqual(["finishedAt", "siteRef", "slug", "unlogged"]);
      expect(data.versions[0]).toMatchObject({ slug: SLUG, unlogged: 1 });
      expect(data.versions[0]!.siteRef).toMatch(/^[0-9a-f]{64}$/);
      const raw = JSON.stringify(mails[0]!.data);
      for (const forbidden of ["m-crew-1", "@", "http", "/_media"]) expect(raw, forbidden).not.toContain(forbidden);
    },
    SLOW,
  );

  it(
    "30 hours unlogged is not yet late; 40 hours without OPS_ALERT_TO fails the run (500) and writes nothing",
    async () => {
      await lateUnfinishedVersion(30);
      const young = await GET(get(`Bearer ${SECRET}`));
      expect(young.status).toBe(200);
      expect(await young.json()).toEqual({ status: "none_late", ownerLedger: { status: "none_late" }, takedowns: { status: "none_late" } });

      await lateUnfinishedVersion(40);
      delete process.env.OPS_ALERT_TO;
      const res = await GET(get(`Bearer ${SECRET}`));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ status: "none_late", ownerLedger: { status: "no_recipient", count: 1 }, takedowns: { status: "none_late" } });
      expect(outbox()).toEqual([]);
    },
    SLOW,
  );
});

describe("unsent shop owner emails", () => {
  afterEach(() => setOrderStoreForTests(undefined));

  it("are checked on the same run: named in the body and in an alert, and nothing is added when there are none", async () => {
    const orders = memoryOrderStore({ catalog: memoryCatalogStore(), now: () => new Date(Date.now() - 2 * 3_600_000) });
    setOrderStoreForTests(orders);
    expect(await (await GET(get(`Bearer ${SECRET}`))).json()).not.toHaveProperty("shopOwnerEmail");
    const paidAt = new Date(Date.now() - 2 * 3_600_000);
    await orders.recordPaid("evt_1", {
      tenantSlug: "alpha-apparel", checkoutSessionId: "cs_test_1", paymentIntentId: "pi_1", accountId: "acct_1TESTalpha",
      fulfillment: "pickup", shippingLabel: null, shippingCents: 0, subtotalCents: 100, taxCents: 0, totalCents: 100, taxChoice: "off",
      buyerName: "Pat Buyer", buyerEmail: "pat@buyer.test", address: null, pickupInstructions: "Side door.", lines: [], paidAt,
    });
    const res = await GET(get(`Bearer ${SECRET}`));
    const body = await res.json();
    expect(body.shopOwnerEmail).toMatchObject({ count: 1 });
    expect(JSON.stringify(body)).not.toMatch(/Pat|buyer\.test/);
  });
});

describe("shop refunds with no order", () => {
  afterEach(() => setOrderStoreForTests(undefined));

  it("the run reports how many are waiting and from how many accounts, with no id in the body", async () => {
    const store = memoryOrderStore({ catalog: memoryCatalogStore() });
    await store.noteUnmatchedRefund("evt_held_a", "acct_1HELD");
    await store.noteUnmatchedRefund("evt_held_b", "acct_1HELD");
    setOrderStoreForTests(store);
    const body = await (await GET(get(`Bearer ${SECRET}`))).text();
    expect(JSON.parse(body).shopUnmatchedRefunds).toEqual({ status: "not_deployed", count: 2, accounts: 1 });
    expect(body).not.toMatch(/evt_|acct_/);
  });
});
