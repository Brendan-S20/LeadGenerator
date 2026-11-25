import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { fakeDb } from "@/lib/providers/db/fake";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "./store";
import { latestTermsAcceptance, recordTermsAcceptance, TERMS_VERSION } from "./terms-acceptance";
import * as terms from "./terms-acceptance";
import { handleBillingEvent } from "./webhook";

/**
 * Issue #55: the buyer's Terms acceptance, stored with the plan when the
 * checkout completes, with the time and the version of the Terms shown.
 */

const SLUG = "acme-hvac";
const SESSION = "cs_test_a1terms";
let dir: string;
let root: StoreRoot;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-terms-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@acme.example" }, root);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const completed = (extra: Partial<Extract<BillingEvent, { type: "checkout.completed" }>> = {}): BillingEvent => ({
  type: "checkout.completed",
  sessionId: SESSION,
  tenantSlug: SLUG,
  tier: "foundation",
  occurredAt: new Date("2026-10-23T18:00:00.000Z"),
  test: true,
  providerEventId: "evt_test_1",
  ...extra,
});

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

describe("the Terms version", () => {
  it("is the effective date printed at the top of docs/legal/terms.md, so a Terms change fails here until it moves", () => {
    const md = readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8");
    const m = /\*\*Effective date: ([A-Z][a-z]+) (\d{1,2}), (\d{4})\*\*/.exec(md);
    expect(m, "the Terms page shows its date").not.toBeNull();
    const [, month, day, year] = m!;
    const iso = `${year}-${String(MONTHS.indexOf(month!) + 1).padStart(2, "0")}-${day!.padStart(2, "0")}`;
    expect(TERMS_VERSION).toBe(iso);
  });
});

describe("the webhook stores the acceptance with the plan", () => {
  it("an accepted box: one row with the session, the completion time and the Terms version, and the plan goes active", async () => {
    const result = await handleBillingEvent(completed({ termsOfService: "accepted" }), root);
    expect(result.record.state).toBe("active");
    expect(await latestTermsAcceptance(SLUG, root)).toEqual({
      slug: SLUG,
      sessionId: SESSION,
      termsOfService: "accepted",
      acceptedAt: "2026-10-23T18:00:00.000Z",
      termsVersion: TERMS_VERSION,
      live: false,
    });
  });

  it("a session that asked for no box stores nothing, and the plan still goes active", async () => {
    for (const termsOfService of [null, undefined]) {
      const result = await handleBillingEvent(completed({ termsOfService, providerEventId: `evt_${String(termsOfService)}` }), root);
      expect(result.applied).toBe(true);
      expect(await latestTermsAcceptance(SLUG, root)).toBeNull();
      await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed" }, root);
    }
  });

  it("a failed write fails the event before the plan is saved, so Stripe retries it", async () => {
    vi.spyOn(terms, "recordTermsAcceptance").mockRejectedValueOnce(new Error("relation terms_acceptances does not exist"));
    await expect(handleBillingEvent(completed({ termsOfService: "accepted" }), root)).rejects.toThrow();
    expect((await loadSubscription(SLUG, root)).state).toBe("claimed");
  });

  it("a replayed event adds no second row", async () => {
    await handleBillingEvent(completed({ termsOfService: "accepted" }), root);
    await recordTermsAcceptance(SLUG, { sessionId: SESSION, termsOfService: "accepted", acceptedAt: new Date(), termsVersion: TERMS_VERSION, live: false }, root);
    const stored = JSON.parse(readFileSync(join(root.subscriptionsRoot, "terms", `${SLUG}.json`), "utf8")) as unknown[];
    expect(stored).toHaveLength(1);
  });
});

describe("Db.termsAcceptances (fake)", () => {
  it("records per tenant, one row per session, newest last, and refuses a bad row", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: SLUG }, { slug: "other-co" }] } });
    const input = { sessionId: SESSION, termsOfService: "accepted" as const, acceptedAt: new Date("2026-10-23T18:00:00.000Z"), termsVersion: "2026-10-23", live: true };
    await db.termsAcceptances.record(SLUG, input);
    await db.termsAcceptances.record(SLUG, input);
    expect(await db.termsAcceptances.latest(SLUG)).toMatchObject({ sessionId: SESSION, live: true, termsVersion: "2026-10-23" });
    expect(await db.termsAcceptances.latest("other-co")).toBeNull();
    for (const bad of [{ sessionId: "sub_1" }, { termsVersion: "October 12" }, { acceptedAt: new Date("nope") }]) {
      await expect(db.termsAcceptances.record(SLUG, { ...input, ...bad }), JSON.stringify(bad)).rejects.toMatchObject({ kind: "invalid_request" });
    }
  });
});
