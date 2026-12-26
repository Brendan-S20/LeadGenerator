import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadSampleFixture, SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { SampleRecordRefusal, type SampleRefusedPath } from "@/lib/schemas/sample";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import { requestMagicLink } from "@/app/_lib/accounts/claim";
import { sendCustomerEmail } from "@/app/_lib/accounts/customer-email";
import { mintPhotoLink, type MintDeps } from "@/app/_lib/photos/link";
import * as files from "@/app/_lib/sites/files";
import * as postgres from "@/app/_lib/sites/postgres";
import { promoteServedSite, saveProspect, writeStoredSite, type StoreRoots } from "@/app/_lib/sites/store";
import { refuseSampleTenant } from "./refuse";

/**
 * SG1 at every app path (docs/03, INV-10, ruling 2026-09-29, sprint kk):
 * "every claim, checkout, publish, photo link, transactional and outbound
 * path refuses a flagged record, by test". One test per path, each through
 * the real entry point, each asserting the refusal names its path and that
 * nothing downstream ran. Checkout is in `src/app/control/account/
 * sample-refusal.test.ts` (it needs the server action's mocks). Outbound
 * lives in `src/lib/providers/outbound` and is integrations'.
 *
 * Mutation proof, run for each wiring on 2026-09-29: deleting the one
 * `refuseSampleTenant` line at the entry point turns its test here red.
 */

const SAMPLE = "quarrenby-marine";
const sample = loadSampleFixture(SAMPLE);
const tmp = mkdtempSync(join(tmpdir(), "sample-refusal-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function roots(): StoreRoots {
  const r = mkdtempSync(join(tmp, "roots-"));
  const out = { prospectsRoot: join(r, "prospects"), sitesRoot: join(r, "sites") };
  mkdirSync(out.prospectsRoot, { recursive: true });
  mkdirSync(out.sitesRoot, { recursive: true });
  return out;
}

async function refusal(run: () => unknown): Promise<SampleRefusedPath | "no refusal"> {
  try {
    await run();
  } catch (err) {
    if (err instanceof SampleRecordRefusal) return err.path;
    throw err;
  }
  return "no refusal";
}

function isEmpty(dir: string): boolean {
  return !existsSync(dir) || readdirSync(dir).length === 0;
}

describe("refuseSampleTenant", () => {
  it("refuses by the flag on any slug, and by a sample's slug with no facts", () => {
    expect(() => refuseSampleTenant("a-real-roofer", "claim", { sample: true })).toThrow(SampleRecordRefusal);
    expect(() => refuseSampleTenant(SAMPLE, "claim")).toThrow(SampleRecordRefusal);
    expect(() => refuseSampleTenant("a-real-roofer", "claim", { sample: false })).not.toThrow();
    expect(() => refuseSampleTenant("a-real-roofer", "claim")).not.toThrow();
    expect(() => refuseSampleTenant(null, "claim")).not.toThrow();
  });
});

describe("tenant_store", () => {
  it("saveProspect refuses a sample, by slug and by flag, and writes nothing", async () => {
    const r = roots();
    expect(await refusal(() => saveProspect({ slug: SAMPLE, facts: sample.facts }, r))).toBe("tenant_store");
    expect(await refusal(() => saveProspect({ slug: "renamed-roofer", facts: sample.facts }, r))).toBe("tenant_store");
    expect(isEmpty(r.prospectsRoot)).toBe(true);
  });

  it("writeStoredSite refuses a sample's slug and writes nothing", async () => {
    const r = roots();
    const site = { pages: { "/": "<!doctype html>" }, generation: {} as never };
    expect(await refusal(() => writeStoredSite(SAMPLE, site, r))).toBe("tenant_store");
    expect(isEmpty(r.sitesRoot)).toBe(true);
  });

  it("the files loader refuses a flagged record found in the store", async () => {
    const r = roots();
    mkdirSync(join(r.prospectsRoot, "renamed-roofer"), { recursive: true });
    writeFileSync(join(r.prospectsRoot, "renamed-roofer", "facts.json"), JSON.stringify(sample.facts));
    expect(await refusal(() => files.loadProspect("renamed-roofer", r))).toBe("tenant_store");
  });

  it("the postgres loader refuses a flagged record found in the store", async () => {
    const db = { tenants: { getBySlug: async () => ({ slug: "renamed-roofer", previewFacts: sample.facts, previewProof: null, presentationSeed: null }) } };
    expect(await refusal(() => postgres.loadProspect(db as never, "renamed-roofer"))).toBe("tenant_store");
  });
});

describe("publish", () => {
  it("promoteServedSite refuses a sample's slug before it reads anything", async () => {
    const r = roots();
    expect(await refusal(() => promoteServedSite(SAMPLE, { replaces: "x", site: {} as never }, r))).toBe("publish");
    expect(isEmpty(r.sitesRoot)).toBe(true);
  });
});

describe("claim", () => {
  it("requestMagicLink refuses a sample before the gate, the throttle or the sender", async () => {
    const send = vi.fn();
    const throttleStore = { take: vi.fn() };
    const path = await refusal(() =>
      requestMagicLink(SAMPLE, "owner@example.com", { origin: "https://customerready.app", previewToken: "k", sender: { send }, throttleStore: throttleStore as never }),
    );
    expect(path).toBe("claim");
    expect(send).not.toHaveBeenCalled();
  });
});

/** Issue #43: the three demo samples Hunter sends, by slug and through each real entry point. */
describe.each(SAMPLE_FIXTURES.map((s) => [s.slug] as const))("issue #43 demo %s", (slug) => {
  it("is refused on every path by slug alone", () => {
    for (const path of ["claim", "checkout", "billing", "publish", "photo_link", "transactional_email", "outbound", "tenant_store"] as const) {
      expect(() => refuseSampleTenant(slug, path), path).toThrow(SampleRecordRefusal);
    }
  });

  it("promoteServedSite refuses it before it reads anything (publish)", async () => {
    const r = roots();
    expect(await refusal(() => promoteServedSite(slug, { replaces: "x", site: {} as never }, r))).toBe("publish");
    expect(isEmpty(r.sitesRoot)).toBe(true);
  });

  it("requestMagicLink refuses it before the sender (claim)", async () => {
    const send = vi.fn();
    const throttleStore = { take: vi.fn() };
    const path = await refusal(() =>
      requestMagicLink(slug, "owner@example.com", { origin: "https://customerready.app", previewToken: "k", sender: { send }, throttleStore: throttleStore as never }),
    );
    expect(path).toBe("claim");
    expect(send).not.toHaveBeenCalled();
    expect(throttleStore.take).not.toHaveBeenCalled();
  });

  it("handleBillingEvent refuses its checkout event before any record is written (checkout and billing)", async () => {
    const root = mkdtempSync(join(tmp, "billing-"));
    const event = { type: "checkout.completed", tenantSlug: slug, sessionId: "cs_test_1", tier: "foundation", occurredAt: new Date(), test: true };
    expect(await refusal(() => handleBillingEvent(event as never, root as never))).toBe("billing");
    expect(isEmpty(root)).toBe(true);
  });

  it("saveProspect refuses its record and writes nothing", async () => {
    const r = roots();
    const { facts } = loadSampleFixture(slug);
    expect(await refusal(() => saveProspect({ slug, facts }, r))).toBe("tenant_store");
    expect(isEmpty(r.prospectsRoot)).toBe(true);
  });
});

describe("billing", () => {
  it("handleBillingEvent refuses a sample's event before its subscription record is read or written", async () => {
    const root = mkdtempSync(join(tmp, "billing-"));
    const event = { type: "checkout.completed", tenantSlug: SAMPLE, sessionId: "cs_test_1", tier: "foundation", occurredAt: new Date(), test: true };
    expect(await refusal(() => handleBillingEvent(event as never, root as never))).toBe("billing");
    expect(isEmpty(root)).toBe(true);
  });
});

describe("photo_link", () => {
  it("mintPhotoLink refuses a sample before any tenant or table is read", async () => {
    const exists = vi.fn(async () => true);
    const mint = vi.fn();
    const deps = { tenant: { exists }, tables: { photoRequests: { mint } } } as unknown as MintDeps;
    expect(await refusal(() => mintPhotoLink(SAMPLE, deps))).toBe("photo_link");
    expect(exists).not.toHaveBeenCalled();
    expect(mint).not.toHaveBeenCalled();
  });
});

describe("transactional_email", () => {
  it("sendCustomerEmail refuses a sample before the sender is called", async () => {
    const send = vi.fn();
    expect(await refusal(() => sendCustomerEmail(SAMPLE, { to: "a@example.com" } as never, { send }))).toBe("transactional_email");
    expect(send).not.toHaveBeenCalled();
    // And a real tenant still sends.
    await sendCustomerEmail("a-real-roofer", { to: "a@example.com" } as never, { send });
    expect(send).toHaveBeenCalledTimes(1);
  });

  /**
   * Every transactional send in src/app is preceded, in the same function,
   * by the refusal. A new send without one fails here, and so does deleting
   * one. Excluded, with the reason: the operator's own `ops_alert` (counts
   * only, to OPS_ALERT_TO, about no tenant; the unnotified check and the leads
   * purge cron), the INV-25 proof suite (a test
   * harness), and `stock-takedown.ts`, whose `deps.sender.send` is the
   * notice-sender port whose real implementation, `stock-takedown-wiring.ts`,
   * refuses before its own transactional send.
   */
  it("every .send( call site in src/app refuses a sample first", () => {
    const EXCLUDED = new Set([
      "src/app/_lib/ops/unnotified-alert.ts",
      "src/app/_lib/suppression/inv25-proof.suite.ts",
      "src/app/_lib/media/stock-takedown.ts",
      // ll4: the leads purge cron's ops_alert (lead_purge_unfinished), counts
      // only, to OPS_ALERT_TO, about no tenant: the same reason as the first.
      "src/app/api/cron/leads-purge/handler.ts",
      // Issue #39: the request purge cron's ops alert (why and when only), and
      // the new request alert. Both go to OPS_ALERT_TO only and are about no
      // tenant: a /start request arrives before any tenant, sample or real, exists.
      "src/app/api/cron/intake-purge/handler.ts",
      "src/app/_lib/ops/intake-alert.ts",
      // Issue #57: the production error alert goes to OPS_ALERT_TO only and
      // carries identifiers (a failure kind, a route, an error class, at most
      // a tenant slug), never to a tenant, sample or real.
      "src/app/_lib/ops/error-alert.ts",
      // Issue #64: the pending Business Profile removal alert goes to
      // OPS_ALERT_TO only, identifiers and times only, never to a tenant,
      // sample or real.
      "src/app/api/cron/gbp-manager/handler.ts",
      // Issue #12: the usage spike ops alert goes to OPS_ALERT_TO only, a
      // tenant slug and numbers, never to a tenant, sample or real.
      "src/app/_lib/ops/sms-spike-mail.ts",
      // The /start confirmation: fixed words to the address on the request, about
      // no tenant, for the same reason as the new request alert above.
      "src/app/_lib/intake/confirmation.ts",
    ]);
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
      });
    const unguarded: string[] = [];
    let sites = 0;
    for (const file of walk(join(process.cwd(), "src/app"))) {
      const rel = file.slice(process.cwd().length + 1);
      if (EXCLUDED.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!/\.send\(/.test(line)) return;
        sites += 1;
        const window = lines.slice(Math.max(0, i - 14), i).join("\n");
        if (!window.includes("refuseSampleTenant(")) unguarded.push(`${rel}:${i + 1}`);
      });
    }
    expect(unguarded).toEqual([]);
    expect(sites).toBeGreaterThanOrEqual(9);
  });
});
