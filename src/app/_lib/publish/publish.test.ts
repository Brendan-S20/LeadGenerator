import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { filesIndexingStore, IndexingUnavailableError } from "@/app/_lib/indexing/store";
import { DbError } from "@/lib/providers/db/errors";
import type { IndexingTable, UnpublishRevokeInput } from "@/lib/providers/db/indexing";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import { gatePublishable, pagesDigest, readPublishable, withRobotsMeta } from "./pages";
import { planRefusal, publishSite, unpublishTenant, type PublishDeps } from "./publish";
import { confirmReview } from "./review";
import type { PublishStore } from "./store";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, tempPublishStore, vandenbergFacts, vandenbergProof } from "./testing";

/**
 * ADR-0034: the publish transition, its order of checks, and unpublish.
 * The version is the vandenberg fixture replay. With its reviews supplied by
 * the owner it passes the publish gate; with the fixture's invented
 * composite reviews it is refused (16 CFR Part 465, INV-22 on the publish
 * surface).
 */

const SLUG = "alpha-roofing";
const AT = new Date("2026-10-17T21:00:00.000Z");
const OWNER = { accountId: "acct_alpha", email: "owner@alpha.example" };

let clean: ProspectRecord;
let cleanServed: ServedSite;
let withReviews: ProspectRecord;
let withReviewsServed: ServedSite;

beforeAll(async () => {
  clean = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  cleanServed = await builtServed(SLUG, clean);
  withReviews = { slug: SLUG, facts: vandenbergFacts(), proof: vandenbergProof() };
  withReviewsServed = await builtServed(SLUG, withReviews);
}, 60_000);

function setup(opts: { record?: ProspectRecord; served?: ServedSite | null } = {}) {
  const store = tempPublishStore();
  const state = { record: opts.record ?? clean, served: opts.served === undefined ? cleanServed : opts.served };
  const source = stubSource(state);
  const deps = (patch: Partial<PublishDeps> = {}): PublishDeps => ({
    live: true,
    store,
    source,
    subscription: async (s) => activePlan(s),
    factsGate: async () => ({ kind: "off" }),
    // Issue #54: these tenants have a phone; no-phone-refusal.test.ts covers the refusal.
    hasPhone: async () => true,
    pause: async () => null,
    now: () => AT,
    ...patch,
  });
  return { store, state, source, deps };
}

async function lastEvent(store: PublishStore) {
  return store.latestEvent(SLUG);
}

describe("the publish render", () => {
  it("has no preview banner, no claim block and no robots meta, and is deterministic", async () => {
    const read = await readPublishable(SLUG, stubSource({ record: clean, served: cleanServed }));
    if (!read.ok) throw new Error(read.reason);
    for (const html of Object.values(read.site.pages)) {
      expect(html).not.toContain("CustomerReady Preview");
      expect(html).not.toContain('name="robots"');
      expect(html).not.toContain("/claim/");
    }
    expect(Object.values(cleanServed.pages).some((html) => html.includes("CustomerReady Preview"))).toBe(true);
    const again = await readPublishable(SLUG, stubSource({ record: clean, served: cleanServed }));
    expect(again.ok && again.site.sha256).toBe(read.site.sha256);
    expect(read.site.sha256).toBe(pagesDigest(read.site.pages));
    expect(read.site.index.map((p) => p.path)).toEqual(cleanServed.inputs!.pages.map((p) => p.path));
  });

  it("is refused when the record's facts moved on from the version", async () => {
    const moved = { ...clean, facts: { ...clean.facts, phone: "(313) 555-0199" } };
    expect(await readPublishable(SLUG, stubSource({ record: moved, served: cleanServed }))).toEqual({ ok: false, reason: "facts_changed" });
    expect(await readPublishable(SLUG, stubSource({ record: clean, served: null }))).toEqual({ ok: false, reason: "no_site" });
    expect(await readPublishable(SLUG, stubSource({ record: null, served: cleanServed }))).toEqual({ ok: false, reason: "no_record" });
  });

  it("the gate runs on the publish surface: invented composite reviews block", async () => {
    const source = stubSource({ record: withReviews, served: withReviewsServed });
    const read = await readPublishable(SLUG, source);
    if (!read.ok) throw new Error(read.reason);
    const gated = await gatePublishable(SLUG, read.site, source);
    expect(gated.passed).toBe(false);
    expect(gated.rules).toContain("INV-22 reviews-surface-provenance");
    const cleanRead = await readPublishable(SLUG, stubSource({ record: clean, served: cleanServed }));
    if (!cleanRead.ok) throw new Error(cleanRead.reason);
    expect(await gatePublishable(SLUG, cleanRead.site, stubSource({ record: clean, served: cleanServed }))).toEqual({ passed: true, rules: [] });
  });

  it("robots meta goes in when not indexable and stays out when indexable", () => {
    const doc = '<!doctype html>\n<html><head>\n<meta charset="utf-8">\n<title>x</title></head></html>';
    expect(withRobotsMeta(doc, false)).toContain('<meta charset="utf-8">\n<meta name="robots" content="noindex, nofollow">');
    expect(withRobotsMeta(doc, true)).toBe(doc);
    expect(withRobotsMeta(withRobotsMeta(doc, false), false)).toBe(withRobotsMeta(doc, false));
  });
});

describe("publishSite: preview -> publishing -> live", () => {
  it("publishes a reviewed, gated site on an active live plan, and records who and which version", async () => {
    const { store, deps } = setup();
    expect(await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT })).toBe("recorded");
    const review = await store.latestReview(SLUG);
    expect(review).toMatchObject({ accountId: "acct_alpha", ownerEmail: "owner@alpha.example", siteRef: "v1", confirmedAt: AT.toISOString() });

    const outcome = await publishSite(SLUG, "owner:acct_alpha", deps());
    expect(outcome).toEqual({ ok: true, publishedAt: AT.toISOString(), ref: "v1" });
    expect(await store.state(SLUG)).toEqual({ status: "live", publishedAt: AT.toISOString() });
    expect(await lastEvent(store)).toMatchObject({ action: "publish", result: "live", actor: "owner:acct_alpha", siteRef: "v1" });
  });

  it("reports texting readiness once, after the site is live, and a failing report changes nothing (#12)", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const seen: string[] = [];
    const texting = async (slug: string) => {
      seen.push(`${slug}:${(await store.state(slug)).status}`);
      throw new Error("texting store down");
    };
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ texting }))).toEqual({ ok: true, publishedAt: AT.toISOString(), ref: "v1" });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ texting }))).toMatchObject({ ok: false, reason: "already_live" });
    expect(seen).toEqual([`${SLUG}:live`]);
  });

  it("the launch hold refuses before anything is read, and writes only the refusal row", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const reads: string[] = [];
    const outcome = await publishSite(
      SLUG,
      "owner:acct_alpha",
      deps({ live: false, subscription: async (s) => (reads.push("sub"), activePlan(s)), factsGate: async () => (reads.push("facts"), { kind: "off" }) }),
    );
    expect(outcome).toEqual({ ok: false, reason: "launch_hold", rules: [] });
    expect(reads).toEqual([]);
    expect(await store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
    expect(await lastEvent(store)).toMatchObject({ action: "refused", result: "launch_hold" });
  });

  it("under the launch hold, every tenant is held (PUBLISH_LIVE has been on since #113, so the hold is passed explicitly)", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    expect(await publishSite(SLUG, "owner:acct_alpha", { ...deps(), live: false })).toMatchObject({ ok: false, reason: "launch_hold" });
  });

  it.each([
    ["claimed", { state: "claimed" as const, live: null }, "plan_not_active"],
    ["past due", { state: "past_due" as const }, "plan_not_active"],
    ["canceled", { state: "canceled" as const }, "plan_not_active"],
    ["test mode", { live: false }, "test_mode"],
    ["unknown mode", { live: null }, "plan_not_active"],
  ])("a %s plan is refused", async (_name, patch, reason) => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ subscription: async (s) => activePlan(s, patch) }))).toMatchObject({ ok: false, reason });
    expect((await store.state(SLUG)).status).toBe("preview");
  });

  it("a plan paused at the provider is refused, and so is a pause read that failed", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ pause: async () => ({ paused: true, resumesAt: null }) }))).toMatchObject({ ok: false, reason: "plan_paused" });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ pause: async () => "unknown" }))).toMatchObject({ ok: false, reason: "unavailable" });
    expect((await store.state(SLUG)).status).toBe("preview");
  });

  it("a test-mode plan publishes only while the test-mode constant allows it", async () => {
    expect(planRefusal({ state: "active", live: false })).toBe("test_mode");
    expect(planRefusal({ state: "active", live: false }, true)).toBeNull();
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ allowTestMode: true, subscription: async (s) => activePlan(s, { live: false }) }))).toMatchObject({ ok: true });
  });

  it("unconfirmed facts refuse (FACT_CONFIRM_STEP_ENABLED stays a precondition)", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    for (const gate of [
      { kind: "needs_confirmation" as const, factsVersion: "x", rows: [] },
      { kind: "held" as const, factsVersion: "x", reportedAt: AT.toISOString() },
      { kind: "unavailable" as const, reason: "read_failed" as const },
    ]) {
      expect(await publishSite(SLUG, "owner:acct_alpha", deps({ factsGate: async () => gate }))).toMatchObject({ ok: false, reason: "facts_unconfirmed" });
    }
    expect((await store.state(SLUG)).status).toBe("preview");
  });

  it("no review, or a review of another version or other bytes, refuses", async () => {
    const { store, state, deps } = setup();
    expect(await publishSite(SLUG, "owner:acct_alpha", deps())).toMatchObject({ ok: false, reason: "review_needed" });
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    state.served = { ...cleanServed, ref: "v2" };
    expect(await publishSite(SLUG, "owner:acct_alpha", deps())).toMatchObject({ ok: false, reason: "review_stale" });
    expect((await store.state(SLUG)).status).toBe("preview");
  });

  it("a QA blocker refuses, writes nothing to the tenant, and leaves the rule ids for ops", async () => {
    const { store, deps } = setup({ record: withReviews, served: withReviewsServed });
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const outcome = await publishSite(SLUG, "owner:acct_alpha", deps());
    expect(outcome).toMatchObject({ ok: false, reason: "qa_blocked" });
    expect(outcome.ok === false && outcome.rules).toContain("INV-22 reviews-surface-provenance");
    expect(await store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
    const event = await lastEvent(store);
    expect(event).toMatchObject({ action: "refused", result: "qa_blocked" });
    expect(event?.rules).toContain("INV-22 reviews-surface-provenance");
  });

  it("an INV-11 state rule blocks: a record with no state cannot publish", async () => {
    // A version stored before the state rule existed: today's pipeline would
    // not build it, so it is the clean version with its digest moved to a
    // record that names no state.
    const noState = { ...clean, facts: { ...clean.facts, region: undefined } } as ProspectRecord;
    const served: ServedSite = { ...cleanServed, ref: "v-nostate", inputs: { ...cleanServed.inputs!, factsSha256: factsDigest(noState.facts) } };
    const { store, deps } = setup({ record: noState, served });
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const outcome = await publishSite(SLUG, "owner:acct_alpha", deps());
    expect(outcome).toMatchObject({ ok: false, reason: "qa_blocked" });
    expect(outcome.ok === false && outcome.rules.some((r) => r.startsWith("INV-11"))).toBe(true);
  }, 30_000);

  it("a live tenant is not published twice, and a sample never publishes", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps())).toMatchObject({ ok: true });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps())).toMatchObject({ ok: false, reason: "already_live" });
    expect(await publishSite("wendlecote-plumbing", "owner:x", deps())).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("a store that throws is unavailable, never a publish", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const broken: PublishStore = { ...store, setState: async () => Promise.reject(new Error("down")) };
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ store: broken }))).toMatchObject({ ok: false, reason: "unavailable" });
  });
});

describe("unpublishTenant", () => {
  it.each([
    ["paused", "paused"],
    ["canceled", "offboarding"],
    ["offboarding", "offboarding"],
  ] as const)("%s moves a live tenant to %s and records it", async (cause, status) => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    await publishSite(SLUG, "owner:acct_alpha", deps());
    expect(await unpublishTenant(SLUG, cause, "billing", { store, now: () => AT })).toBe("unpublished");
    expect((await store.state(SLUG)).status).toBe(status);
    expect(await lastEvent(store)).toMatchObject({ action: "unpublish", result: cause, actor: "billing" });
    expect(await unpublishTenant(SLUG, cause, "billing", { store })).toBe("not_live");
  });

  it("a tenant that never published is left alone, and a failed write says so", async () => {
    const { store } = setup();
    expect(await unpublishTenant(SLUG, "paused", "billing", { store })).toBe("not_live");
    expect((await store.state(SLUG)).status).toBe("preview");
    await store.setState(SLUG, { status: "live", publishedAt: AT.toISOString() });
    const broken: PublishStore = { ...store, setState: async () => Promise.reject(new Error("down")) };
    expect(await unpublishTenant(SLUG, "paused", "billing", { store: broken })).toBe("failed");
  });

  it("issue #251: a hold or take-down on an already paused tenant records its cause (recorded), status unchanged", async () => {
    for (const cause of ["operator_hold", "owner_takedown_request"] as const) {
      const { store } = setup();
      await store.setState(SLUG, { status: "live", publishedAt: AT.toISOString() });
      expect(await unpublishTenant(SLUG, "paused", "billing", { store, now: () => AT })).toBe("unpublished");
      expect(await unpublishTenant(SLUG, cause, "operator:op1", { store, now: () => AT })).toBe("recorded");
      expect((await store.state(SLUG)).status).toBe("paused");
      expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ action: "unpublish", result: cause, actor: "operator:op1" });
    }
  });

  it("issue #251: a billing cause on a paused tenant still writes nothing, and a never-published tenant takes no hold", async () => {
    const { store } = setup();
    await store.setState(SLUG, { status: "live", publishedAt: AT.toISOString() });
    await unpublishTenant(SLUG, "paused", "billing", { store, now: () => AT });
    const before = await store.latestEvent(SLUG);
    expect(await unpublishTenant(SLUG, "paused", "billing", { store })).toBe("not_live");
    expect(await store.latestEvent(SLUG)).toEqual(before);
    const fresh = setup().store;
    expect(await unpublishTenant(SLUG, "operator_hold", "operator:op1", { store: fresh })).toBe("not_live");
    expect(await fresh.latestEvent(SLUG)).toBeNull();
  });

  it("issue #251: a hold on a paused tenant whose record cannot be written says failed", async () => {
    const { store } = setup();
    await store.setState(SLUG, { status: "paused" });
    const broken: PublishStore = { ...store, logEvent: async () => Promise.reject(new Error("down")) };
    expect(await unpublishTenant(SLUG, "operator_hold", "operator:op1", { store: broken })).toBe("failed");
  });

  it("a paused tenant can publish again once it is reviewed", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    await publishSite(SLUG, "owner:acct_alpha", deps());
    await unpublishTenant(SLUG, "paused", "ops:op1", { store });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps())).toMatchObject({ ok: true });
    expect((await store.state(SLUG)).status).toBe("live");
  });
});

describe("unpublishTenant and the index approval (issue #41, ADR-0055)", () => {
  const indexingDir = () => mkdtempSync(join(tmpdir(), "publish-indexing-"));
  const approved = async (indexing: IndexingTable) => indexing.approve(SLUG, { actor: "operator:brendan", paths: ["/"], at: AT });

  it("with 0059 (unpublishAndRevoke), one call does the status, the ledger and the revoke, and reports the revoke", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    await publishSite(SLUG, "owner:acct_alpha", deps());
    const calls: Array<[string, UnpublishRevokeInput]> = [];
    const reported: string[] = [];
    const one: IndexingTable = {
      ...filesIndexingStore({ indexingRoot: indexingDir() }),
      unpublishAndRevoke: async (slug, input) => (calls.push([slug, input]), { outcome: "unpublished", revoked: true }),
    };
    expect(await unpublishTenant(SLUG, "canceled", "billing", { store, indexing: one, now: () => AT, onIndexRevoke: (o) => reported.push(o) })).toBe("unpublished");
    expect(calls).toEqual([[SLUG, { status: "offboarding", cause: "canceled", actor: "billing", reason: "billing_unpublish", at: AT }]]);
    expect(reported).toEqual(["revoked"]);
    // The function did the status write: the store's own status is untouched by this path.
    expect((await store.state(SLUG)).status).toBe("live");
    const notLive: IndexingTable = { ...one, unpublishAndRevoke: async () => ({ outcome: "not_live", revoked: false }) };
    expect(await unpublishTenant(SLUG, "paused", "billing", { store, indexing: notLive })).toBe("not_live");
  });

  it("before 0059 (unpublishAndRevoke answers null) the separate writes run: status, ledger, then the revoke row with the cause's reason", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    await publishSite(SLUG, "owner:acct_alpha", deps());
    const files = filesIndexingStore({ indexingRoot: indexingDir() });
    await approved(files);
    const notYet: IndexingTable = { ...files, unpublishAndRevoke: async () => null };
    const reported: string[] = [];
    expect(await unpublishTenant(SLUG, "paused", "billing", { store, indexing: notYet, now: () => AT, onIndexRevoke: (o) => reported.push(o) })).toBe("unpublished");
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await files.state(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await files.events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "billing", reason: "billing_unpublish" });
    expect(reported).toEqual(["revoked"]);
  });

  it("a revoke that fails is reported as failed, never hides the unpublish, and the approval cannot ride a resume: the publish clears it (republish) or refuses", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    await publishSite(SLUG, "owner:acct_alpha", deps());
    const files = filesIndexingStore({ indexingRoot: indexingDir() });
    await approved(files);
    const broken: IndexingTable = { ...files, revoke: async () => Promise.reject(new Error("down")) };
    const reported: string[] = [];
    expect(await unpublishTenant(SLUG, "canceled", "billing", { store, indexing: broken, now: () => AT, onIndexRevoke: (o) => reported.push(o) })).toBe("unpublished");
    expect(reported).toEqual(["failed"]);
    expect((await store.state(SLUG)).status).toBe("offboarding");
    expect((await files.state(SLUG)).approvedBy).toBe("operator:brendan");

    // Resubscribed, the revoke still broken: the publish refuses rather than go live with the old approval.
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ indexing: broken }))).toEqual({ ok: false, reason: "unavailable", rules: [] });
    expect((await store.state(SLUG)).status).toBe("offboarding");

    // The revoke works again: the publish clears the approval first, with its own row.
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ indexing: files }))).toMatchObject({ ok: true });
    expect((await store.state(SLUG)).status).toBe("live");
    expect(await files.state(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await files.events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "owner:acct_alpha", reason: "republish" });
  });

  it("a publish with no approval writes no revoke row; only the missing-column error (0057 not applied) lets a publish through an unreadable approval", async () => {
    const { store, deps } = setup();
    await confirmReview(SLUG, OWNER, { store, source: deps().source!, now: () => AT });
    const files = filesIndexingStore({ indexingRoot: indexingDir() });
    expect(await publishSite(SLUG, "owner:acct_alpha", deps({ indexing: files }))).toMatchObject({ ok: true });
    expect(await files.events(SLUG)).toEqual([]);
    await unpublishTenant(SLUG, "paused", "billing", { store, indexing: files });
    const missingErrors = [
      new DbError("invalid_request", "indexing.state", { code: "42703", status: 400 }),
      new DbError("invalid_request", "indexing.state", { code: "PGRST204", status: 400 }),
      new IndexingUnavailableError(),
    ];
    for (const err of missingErrors) {
      const missing: IndexingTable = { ...files, state: async () => Promise.reject(err) };
      expect(await publishSite(SLUG, "owner:acct_alpha", deps({ indexing: missing })), err.name).toMatchObject({ ok: true });
      await unpublishTenant(SLUG, "paused", "billing", { store, indexing: files });
    }
    // Any other read failure could hide a stale approval: the publish refuses.
    for (const err of [new Error("down"), new DbError("timeout", "indexing.state"), new DbError("invalid_request", "indexing.state", { code: "22P02", status: 400 })]) {
      const unreadable: IndexingTable = { ...files, state: async () => Promise.reject(err) };
      expect(await publishSite(SLUG, "owner:acct_alpha", deps({ indexing: unreadable }))).toEqual({ ok: false, reason: "unavailable", rules: [] });
    }
    expect((await store.state(SLUG)).status).toBe("paused");
  });
});
