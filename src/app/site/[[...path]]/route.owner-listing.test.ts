import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { confirmFacts, loadFactsGate, type FactsGateDeps } from "@/app/_lib/accounts/fact-confirm";
import { saveTownEvidence } from "@/app/_lib/accounts/town-evidence";
import { handleBillingEvent } from "@/app/_lib/billing/webhook";
import { emptySubscription, overwriteSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { approveIndexing, indexApproval, revokeIndexing } from "@/app/_lib/indexing/approve";
import { indexingStore } from "@/app/_lib/indexing/store";
import { listIndexingRows } from "@/app/_lib/ops/indexing-list";
import { indexingReview } from "@/app/_lib/ops/indexing-review";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { livePublishSwap } from "@/app/_lib/publish/media-republish";
import { livePublishDeps } from "@/app/_lib/publish/republish";
import { ownerApproveListing, ownerPublish, ownerPublishView } from "@/app/_lib/publish/review";
import { publishStore } from "@/app/_lib/publish/store";
import { ownerSuppliedProof, paidPlan, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { filesAttestationStore, recordConfirmation, type AttestationStore } from "@/app/_lib/sites/attestations";
import { promoteFactDraft, type DraftPromoteDeps } from "@/app/_lib/sites/fact-draft";
import { paidFactsRefusal } from "@/app/_lib/sites/facts-confirmed";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { regenerateSite, type RegenerateDeps } from "@/app/_lib/sites/regenerate";
import { loadProspect, promoteServedSite, readFactDraft, readServedSite, recordRegenerateDiscard, saveProspect, writeFactDraft } from "@/app/_lib/sites/store";
import { installMemoryTakedownRequestsForTests } from "@/app/_lib/takedown/memory";
import type { BillingEvent } from "@/lib/providers/billing";
import type { ProofFeed } from "@/lib/schemas/site";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { GET } from "./route";

/**
 * Issue #41, ADR-0055 amendment of 2026-12-26, with PUBLIC_SITES_INDEXABLE
 * flipped here only: a site is listed when its plan is paid and its owner
 * approved the live version, and in no other case. Every case goes through
 * the public route, and `expectListed` / `expectUnlisted` read robots.txt,
 * sitemap.xml, the header, the meta and the canonical together, so the site
 * map and the pages cannot disagree.
 */

const flags = vi.hoisted(() => ({ on: true }));
vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  get PUBLIC_SITES_INDEXABLE() {
    return flags.on;
  },
}));
vi.mock("@/app/_lib/domains/serving", () => ({ customDomainStillServes: async () => "serve" }));
vi.mock("@/app/_lib/ops/domains", () => ({ tenantDomainForOps: async () => null, listTenantDomains: async () => null }));
const build = vi.hoisted(() => ({ channel: "api" }));
vi.mock("@/app/_lib/publish/pages", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/publish/pages")>();
  return {
    ...real,
    readPublishable: async (...args: Parameters<typeof real.readPublishable>) => {
      const read = await real.readPublishable(...args);
      return read.ok ? { ok: true as const, site: { ...read.site, channel: build.channel } } : read;
    },
  };
});

const SLUG = "vandenberg-roofing";
const AT = new Date("2026-12-01T20:00:00.000Z");
const WHO = { accountId: "acct_alpha", email: "owner@alpha.example" };
const DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"] as const;
const PUBLISH = { live: true, factsGate: async () => ({ kind: "off" }) as const, pause: async () => null, now: () => AT };
let dir: string;

beforeEach(() => {
  build.channel = "api";
  flags.on = true;
  dir = mkdtempSync(join(tmpdir(), "northlight-owner-listing-"));
  for (const k of DIRS) process.env[k] = join(dir, k);
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  installMemoryTakedownRequestsForTests(null);
  useFixtureModels();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of [...DIRS, "PREVIEW_SHARE_SECRET"]) delete process.env[k];
  installMemoryTakedownRequestsForTests(null);
});

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const get = (path: string, slug = SLUG, isPublic = true) => {
  const host = `${slug}.customerready.app`;
  return GET(new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug, ...(isPublic ? { [INDEXABLE_HEADER]: "1" } : {}) }) }), params(path));
};

async function buildSite(slug = SLUG, proof: ProofFeed = ownerSuppliedProof()): Promise<void> {
  await saveProspect({ slug, facts: vandenbergFacts(), proof });
  await get("/", slug, false);
}
const confirmAndPublish = (slug = SLUG) => ownerPublish(slug, WHO, true, PUBLISH);
/** Paid, reviewed and published by the owner in one step on /account. */
async function seedListed(slug = SLUG): Promise<void> {
  await buildSite(slug);
  await overwriteSubscription(paidPlan(slug));
  expect(await confirmAndPublish(slug)).toBe("live");
}
const pagesOf = async (slug: string) => (await readServedSite(slug))!.inputs!.plan.pages.map((p) => p.path);

async function expectListed(slug = SLUG): Promise<void> {
  const origin = `https://${slug}.customerready.app`;
  expect(await (await get("/robots.txt", slug)).text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
  const map = await get("/sitemap.xml", slug);
  expect(map.status).toBe(200);
  const locs = [...(await map.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
  expect(locs).toContain(origin);
  // Both directions: every address in the map is indexable, and every page of the site is in the map.
  for (const loc of locs) {
    const res = await get(new URL(loc).pathname, slug);
    expect([loc, res.status, res.headers.get("x-robots-tag")]).toEqual([loc, 200, "index, follow"]);
    const html = await res.text();
    expect(html).not.toContain('name="robots"');
    expect(html).toContain(`<link rel="canonical" href="${loc}">`);
  }
  for (const path of await pagesOf(slug)) expect(locs).toContain(path === "/" ? origin : `${origin}${path}`);
}

async function expectUnlisted(slug = SLUG): Promise<void> {
  // Crawlable, so a search engine that knew the site can read the noindex; no site map anywhere.
  expect(await (await get("/robots.txt", slug)).text()).toBe("User-agent: *\nAllow: /\n");
  const map = await get("/sitemap.xml", slug);
  expect([map.status, map.headers.get("x-robots-tag")]).toEqual([404, "noindex, nofollow"]);
  for (const path of [...(await pagesOf(slug)), "/privacy"]) {
    const res = await get(path, slug);
    expect([path, res.status, res.headers.get("x-robots-tag")]).toEqual([path, 200, "noindex, nofollow"]);
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toContain('rel="canonical"');
  }
}
async function expectDown(slug = SLUG): Promise<void> {
  for (const path of ["/", "/privacy", "/robots.txt", "/sitemap.xml"]) {
    const res = await get(path, slug);
    expect([path, res.status, res.headers.get("x-robots-tag")]).toEqual([path, 404, "noindex, nofollow"]);
  }
}
const event = (type: string, patch: Record<string, unknown> = {}) => ({ type, sessionId: "cs_live_alpha", tenantSlug: SLUG, tier: "foundation", occurredAt: AT, test: false, ...patch }) as unknown as BillingEvent;

describe("listed: an active paid plan and the owner's approval", () => {
  it("Confirm and publish lists the site, and the ledger names the owner and the pages", async () => {
    await seedListed();
    await expectListed();
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: AT.toISOString(), approvedBy: "owner:acct_alpha" });
    expect(await indexingStore().events(SLUG)).toMatchObject([{ action: "approve", actor: "owner:acct_alpha", paths: expect.arrayContaining(["/", "/roof-repair"]) as string[] }]);
  });

  it("paid and built but not approved by the owner is not even public, and an unticked box records nothing", async () => {
    await buildSite();
    await overwriteSubscription(paidPlan(SLUG));
    expect(await ownerPublish(SLUG, WHO, false, PUBLISH)).toBe("review_needed");
    expect(await publishSite(SLUG, "operator:op_1", PUBLISH)).toMatchObject({ ok: false, reason: "review_needed" });
    await expectDown();
    expect(await indexingStore().events(SLUG)).toEqual([]);
  });

  it("approval without a paid plan, and a paid plan without approval, each list nothing", async () => {
    // Bought after we published it: public and paid, never reviewed by its owner.
    await buildSite(SLUG, { reviews: [] } as unknown as ProofFeed);
    expect(await publishOutreach(SLUG, "operator:op_1", { live: true, now: () => AT })).toMatchObject({ ok: true });
    await overwriteSubscription(paidPlan(SLUG));
    await expectUnlisted();
    expect(await approveIndexing(SLUG, "operator:op_1")).toEqual({ ok: false, reason: "not_reviewed", rules: [] });
    // The owner's account offers the approval; ticking the box and pressing the button lists it.
    const view = await ownerPublishView(SLUG, { state: "active" }, { root: "customerready.app", token: "t" });
    expect(view).toMatchObject({ kind: "live", listing: { kind: "offer" } });
    expect(await ownerApproveListing(SLUG, WHO, false)).toBe("review_needed");
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
    expect(await ownerPublishView(SLUG, { state: "active" }, { root: "customerready.app", token: "t" })).toMatchObject({ kind: "live", listing: { kind: "listed" } });
    // The same approval on a plan that stops being a paid one.
    await overwriteSubscription(paidPlan(SLUG, { receipts: [] }));
    await expectUnlisted();
  });
});

describe("when the plan changes", () => {
  it("past due: a listed site stays listed while the payment is retried; an unlisted one cannot become listed", async () => {
    await seedListed();
    await overwriteSubscription(paidPlan(SLUG, { state: "past_due" }));
    await expectListed();
    await revokeIndexing(SLUG, "billing", "billing_unpublish");
    await expectUnlisted();
    expect(await ownerPublishView(SLUG, { state: "past_due" }, { root: "customerready.app", token: "t" })).not.toHaveProperty("listing");
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: false, reason: "not_paying" });
    await expectUnlisted();
  });

  it("paused: the site comes down and is not listed; resumed, it is public and unlisted until the owner approves again", async () => {
    await seedListed();
    expect(await unpublishTenant(SLUG, "paused", "billing", { now: () => AT })).toBe("unpublished");
    await expectDown();
    expect(await indexApproval(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect(await publishSite(SLUG, "billing", PUBLISH)).toMatchObject({ ok: true });
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
  });

  it("canceled: the billing event takes the site down and the approval off; bought again, it needs the owner again", async () => {
    await seedListed();
    expect((await handleBillingEvent(event("subscription.canceled"))).record.state).toBe("canceled");
    await expectDown();
    expect((await indexingStore().events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: "billing", reason: "billing_unpublish" });
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: false, reason: "not_live" });
    await overwriteSubscription(paidPlan(SLUG));
    await expectDown();
    expect(await confirmAndPublish()).toBe("live");
    await expectListed();
  });

  it("canceled, and the take-down write failed: the canceled plan alone stops the listing", async () => {
    await seedListed();
    await overwriteSubscription(paidPlan(SLUG, { state: "canceled" }));
    expect((await indexApproval(SLUG)).approvedBy).toBe("owner:acct_alpha");
    await expectUnlisted();
  });
});

describe("the plan running now, not the one before it", () => {
  const paid = (invoiceId: string, sessionId: string, at: string) => event("invoice.paid", { sessionId, invoiceId, amountPaidCents: 14900, currency: "usd", occurredAt: new Date(at) });

  it("paused, and the take-down write failed: the site is still up but no longer listed", async () => {
    await seedListed();
    const paused = event("subscription.updated", { paused: true, occurredAt: new Date("2026-12-05T12:00:00.000Z") });
    expect((await handleBillingEvent(paused, undefined, { unpublish: async () => "failed" })).record.state).toBe("active");
    expect((await publishStore().state(SLUG)).status).toBe("live");
    expect((await indexApproval(SLUG)).approvedBy).toBe("owner:acct_alpha");
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: false, reason: "not_paying" });
    await handleBillingEvent(event("subscription.updated", { paused: false, occurredAt: new Date("2026-12-06T12:00:00.000Z") }));
    await expectListed();
  });

  it("bought again: an invoice from the canceled plan does not count; the new plan's own paid invoice does", async () => {
    await seedListed();
    await handleBillingEvent(event("subscription.canceled", { occurredAt: new Date("2026-12-05T12:00:00.000Z") }));
    await handleBillingEvent(event("checkout.completed", { sessionId: "cs_live_second", occurredAt: new Date("2026-12-07T12:00:00.000Z") }));
    expect(await confirmAndPublish()).toBe("live");
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
    await handleBillingEvent(paid("in_second", "cs_live_second", "2026-12-07T12:01:00.000Z"));
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
  });

  it("paused, canceled, then bought again: the old pause does not hold the new plan", async () => {
    await seedListed();
    await handleBillingEvent(event("subscription.updated", { paused: true, occurredAt: new Date("2026-12-04T12:00:00.000Z") }));
    await expectDown();
    await handleBillingEvent(event("subscription.canceled", { occurredAt: new Date("2026-12-05T12:00:00.000Z") }));
    await handleBillingEvent(event("checkout.completed", { sessionId: "cs_live_second", occurredAt: new Date("2026-12-07T12:00:00.000Z") }));
    await handleBillingEvent(paid("in_second", "cs_live_second", "2026-12-07T12:01:00.000Z"));
    expect(await confirmAndPublish()).toBe("live");
    await expectListed();
  });
});

describe("the switch, and approvals from before it", () => {
  const view = () => ownerPublishView(SLUG, { state: "active" }, { root: "customerready.app", token: "t" });
  /** Paid, reviewed and published under the old words, then approved by an operator. */
  const seedOldApproval = async () => {
    flags.on = false;
    await buildSite();
    await overwriteSubscription(paidPlan(SLUG));
    expect(await confirmAndPublish()).toBe("live");
    expect(await indexingStore().events(SLUG)).toEqual([]);
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: true });
  };

  it("off: nothing is listed, not even the owner's own approval, and no box is offered", async () => {
    await seedListed();
    await expectListed();
    flags.on = false;
    await expectUnlisted();
    expect((await listIndexingRows()).map((r) => [r.slug, r.listed])).toEqual([[SLUG, false]]);
    expect(await indexingReview(SLUG)).toMatchObject({ indexable: false, switchOn: false });
    await revokeIndexing(SLUG, "billing", "billing_unpublish");
    expect(await view()).not.toHaveProperty("listing");
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
  });

  it("an operator's earlier approval lists nothing, off or on; the owner is offered the box, and their approval lists the site", async () => {
    await seedOldApproval();
    await expectUnlisted();
    flags.on = true;
    await expectUnlisted();
    expect((await listIndexingRows()).map((r) => [r.slug, r.listed])).toEqual([[SLUG, false]]);
    expect(await indexingReview(SLUG)).toMatchObject({ indexable: false, switchOn: true });
    expect(await view()).toMatchObject({ kind: "live", listing: { kind: "offer" } });
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
    expect((await listIndexingRows()).map((r) => [r.slug, r.listed])).toEqual([[SLUG, true]]);
    expect(await indexingReview(SLUG)).toMatchObject({ indexable: true, canApprove: false });
  });

  it("past due and listed, then the plan ends: down on the cancel, and unlisted by the plan alone if the take-down fails", async () => {
    await seedListed();
    await handleBillingEvent(event("payment.failed", { occurredAt: new Date("2026-12-04T12:00:00.000Z") }));
    await expectListed();
    await handleBillingEvent(event("subscription.canceled", { occurredAt: new Date("2026-12-05T12:00:00.000Z") }), undefined, { unpublish: async () => "failed" });
    expect((await publishStore().state(SLUG)).status).toBe("live");
    await expectUnlisted();
  });
});

describe("ops and take-downs", () => {
  it("an operator's revoke stands: the owner is not offered the box and cannot approve over it", async () => {
    await seedListed();
    expect(await revokeIndexing(SLUG, "operator:op_1", "operator")).toBe("revoked");
    await expectUnlisted();
    expect(await ownerPublishView(SLUG, { state: "active" }, { root: "customerready.app", token: "t" })).not.toHaveProperty("listing");
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
    await expectUnlisted();
    // An operator's approval lifts that revoke and lists nothing; the owner's own approval lists it.
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: true });
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
    expect(await approveIndexing(SLUG, "operator:op_1")).toEqual({ ok: false, reason: "owner_approved", rules: [] });
    await expectListed();
  });

  it("an open take-down request refuses the owner's approval", async () => {
    await seedListed();
    await revokeIndexing(SLUG, "takedown:req_1", "takedown_request");
    expect(await ownerApproveListing(SLUG, WHO, true, { openTakedowns: async () => 1 })).toBe("listing_refused");
    await expectUnlisted();
    expect(await ownerApproveListing(SLUG, WHO, true, { openTakedowns: async () => 0 })).toBe("listed");
  });
});

/** Each case is public with an approval forced into the record, the worst case, and must still list nothing. */
describe("an unpaid or test site is never listed, even with an approval on the record", () => {
  const plans: Array<[string, Partial<SubscriptionRecord>]> = [
    ["no plan", { state: "none" }],
    ["claimed, not bought", { state: "claimed" }],
    ["canceled", { state: "canceled" }],
    ["trial: no invoice", { receipts: [] }],
    ["free: a zero invoice", { receipts: paidPlan(SLUG).receipts.map((r) => ({ ...r, amountPaidCents: 0 })) as SubscriptionRecord["receipts"] }],
    ["test-mode plan", { live: false }],
    ["test-mode invoice", { receipts: paidPlan(SLUG).receipts.map((r) => ({ ...r, live: false })) }],
    ["mode unknown", { live: null }],
    ["no owner account", { accountId: null }],
  ];
  it.each(plans)("%s", async (_label, patch) => {
    await seedListed();
    await overwriteSubscription(patch.state === "none" ? emptySubscription(SLUG) : paidPlan(SLUG, patch));
    expect((await indexApproval(SLUG)).approvedAt).not.toBeNull();
    await expectUnlisted();
    expect(await approveIndexing(SLUG, "operator:op_1")).toMatchObject({ ok: false, reason: "not_paying" });
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listing_refused");
  });

  it.each([
    ["a cr-test- tenant", "cr-test-roofing"],
    ["our own test site by name", "brendan-test-roofing"],
    ["one of our tenants by setting", "our-own-roofing"],
  ])("%s on a paid live-mode plan with a real paid invoice", async (_label, slug) => {
    vi.stubEnv("ANALYTICS_INTERNAL_TENANTS", "our-own-roofing");
    await seedListed(slug);
    expect(await indexingStore().events(slug)).toEqual([]);
    await indexingStore().approve(slug, { actor: "owner:acct_alpha", paths: ["/"], at: AT });
    await expectUnlisted(slug);
    vi.unstubAllEnvs();
  });

  it("a replayed fixture build", async () => {
    await seedListed();
    await expectListed();
    build.channel = "fixture-replay";
    await expectUnlisted();
  });

  it("an outreach site, approved by force", async () => {
    await buildSite(SLUG, { reviews: [] } as unknown as ProofFeed);
    expect(await publishOutreach(SLUG, "operator:op_1", { live: true, now: () => AT })).toMatchObject({ ok: true });
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    await expectUnlisted();
  });

  it("a preview: robots.txt disallows, no site map, every page noindex", async () => {
    await buildSite();
    expect(await (await get("/robots.txt", SLUG, false)).text()).toBe("User-agent: *\nDisallow: /\n");
    expect((await get("/sitemap.xml", SLUG, false)).status).toBe(404);
    expect((await get("/", SLUG, false)).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("a sample cannot be approved", async () => {
    expect(await approveIndexing("tessaloma-plumbing", "operator:op_1")).toMatchObject({ ok: false });
  });

  it("the plan read failing is not listed", async () => {
    await seedListed();
    const real = publishStore();
    const { siteListed } = await import("@/app/_lib/indexing/approve");
    const { readPublishable } = await import("@/app/_lib/publish/pages");
    const read = await readPublishable(SLUG);
    if (!read.ok) throw new Error("no site");
    const broken = { ...real, latestEvent: async () => Promise.reject(new Error("down")) };
    expect(await siteListed(SLUG, await indexApproval(SLUG), read.site, { publish: broken })).toBe(false);
  });
});

describe("when the owner makes a later change", () => {
  let store: AttestationStore;
  const kk6: RegenerateDeps["factsConfirmation"] = (slug, facts) => paidFactsRefusal(slug, facts, { enabled: true, subscriptionState: async () => "active", store });
  const mail = { send: async () => undefined };
  const owner = { claimed: async () => true, recipient: async () => WHO.email, siteLink: async () => "https://vandenberg-roofing.customerready.app/" };
  const served = { prospect: (s: string) => loadProspect(s), readServed: (s: string) => readServedSite(s), promote: (s: string, a: Parameters<typeof promoteServedSite>[1]) => promoteServedSite(s, a) };
  const promote = (): DraftPromoteDeps => ({ ...served, ...owner, readDraft: (s) => readFactDraft(s), email: mail, replyTo: "help@customerready.test", factsConfirmation: kk6, livePublish: livePublishDeps() });
  const gate = (): FactsGateDeps => ({ enabled: true, draftsEnabled: true, store, promoteDraft: (s) => promoteFactDraft(s, promote()) });

  it("the approved version stays listed while the change waits; once the owner confirms it, the new version is listed with no gap", async () => {
    store = filesAttestationStore(join(dir, "facts"));
    await buildSite();
    await overwriteSubscription(paidPlan(SLUG, { tier: "growth" }));
    const facts = (await loadProspect(SLUG))!.facts;
    await recordConfirmation(SLUG, { facts, factsVersion: factsDigest(facts), actor: WHO.accountId, wording: "These facts are right." }, store);
    expect(await confirmAndPublish()).toBe("live");
    const first = (await readServedSite(SLUG))!.generation;
    await expectListed();

    const e = townEntry("Harper Woods");
    expect(
      await saveTownEvidence(
        SLUG,
        { town: e.town, job: e.job, detail: e.detail, review: e.review.body, author: e.review.author, rating: "5", attested: true, accountId: WHO.accountId },
        { store: { insert: async () => [] } as unknown as OwnerEnteredStore, loadPack: async () => "trades_replacement" },
      ),
    ).toEqual({ kind: "saved" });
    const map = async () => (await get("/sitemap.xml")).text();
    await expectListed();
    expect(await map()).not.toContain("/areas/harper-woods");
    expect(
      await regenerateSite(SLUG, {
        ...served,
        ...owner,
        recordDiscard: (s, d) => recordRegenerateDiscard(s, d),
        firstGeneration: async () => {
          throw new Error("unused");
        },
        email: mail,
        replyTo: "help@customerready.test",
        channel: () => "fixture-replay",
        stockPort: null,
        factsConfirmation: kk6,
        writeDraft: (s, d) => writeFactDraft(s, d),
        draftsEnabled: true,
      }),
    ).toMatchObject({ kind: "drafted" });
    expect(await loadFactsGate(SLUG, gate())).toMatchObject({ kind: "needs_confirmation", draft: true });
    await expectListed();
    expect(await map()).not.toContain("/areas/harper-woods");

    expect(await confirmFacts(SLUG, { factsVersion: factsDigest((await loadProspect(SLUG))!.facts), attested: true, accountId: WHO.accountId }, gate())).toEqual({ ok: true, published: "promoted" });
    expect((await readServedSite(SLUG))!.generation).not.toEqual(first);
    await expectListed();
    expect(await map()).toContain("/areas/harper-woods");
  });

  /** The swap #1011 makes: a new stored version with its own publish row. */
  const swapPhotos = async (at: string) => {
    const now = (await readServedSite(SLUG))!;
    const out = await promoteServedSite(SLUG, { replaces: now.ref, site: { pages: now.pages, inputs: now.inputs!, generation: { ...now.generation, channel: "promote", finishedAt: at } } });
    if (out.outcome === "stale") throw new Error("stale");
    expect(out.ref).not.toBe(now.ref);
    await livePublishSwap({ now: () => new Date(at) }).publish(SLUG, out.ref);
  };

  it("a photo swap keeps a listed site listed; a swap on a site its owner never approved for search lists nothing", async () => {
    await seedListed();
    await swapPhotos("2026-12-03T12:00:00.000Z");
    await expectListed();
    // Taken out of search, swapped again, then an approval dated after the swap that no owner review backs.
    await revokeIndexing(SLUG, "billing", "billing_unpublish");
    await swapPhotos("2026-12-04T12:00:00.000Z");
    await expectUnlisted();
    await indexingStore().approve(SLUG, { actor: "owner:acct_alpha", paths: ["/"], at: new Date("2026-12-05T12:00:00.000Z") });
    await expectUnlisted();
    // The real approval records the owner's review of the swapped version.
    expect(await ownerApproveListing(SLUG, WHO, true)).toBe("listed");
    await expectListed();
  });

  it("a version the owner did not approve is not listed, even if a publish row names it", async () => {
    await seedListed();
    await publishStore().logEvent(SLUG, { action: "publish", result: "live", actor: "operator:op_1", siteRef: "another-version", rules: [], at: AT });
    for (const path of ["/", "/sitemap.xml"]) expect([path, (await get(path)).status]).toEqual([path, 503]);
    expect((await get("/")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});
