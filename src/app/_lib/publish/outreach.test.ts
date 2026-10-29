import { beforeAll, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { saveProspect } from "@/app/_lib/sites/postgres";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import type { ProofFeed } from "@/lib/schemas/site";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, tempPublishStore, vandenbergFacts, vandenbergProof } from "./testing";
import { emptySubscription } from "@/app/_lib/billing/store";
import { OUTREACH_RESULT, publishOutreach, publishReadiness, READINESS_APPLIES, servesAsOutreach, type OutreachDeps } from "./outreach";
import { OUTREACH_NOTICE_COPY, takedownHref, withOutreachNotice } from "./outreach-notice";
import { confirmReview } from "./review";
import { dbPublishStore, type PublishStore } from "./store";
import { unpublishTenant } from "./publish";

/**
 * Issue #98: the readiness dry run, the operator's outreach publish, and
 * Take offline's two causes. The site is the vandenberg fixture replay.
 * With no proof feed it is a clean outreach candidate; with the fixture's
 * invented composite reviews it is refused twice over (the QA gate on the
 * publish surface, and the outreach content rule).
 */

const SLUG = "vandenberg-roofing";
const AT = new Date("2026-10-28T19:00:00.000Z");
const ACTOR = "operator:op_dana";

let bare: ProspectRecord;
let bareServed: ServedSite;
let vandenberg: ProspectRecord;
let vandenbergServed: ServedSite;
let owned: ProspectRecord;
let ownedServed: ServedSite;

beforeAll(async () => {
  // An empty proof feed: the plan's reviews section has nothing to show, so it renders none.
  bare = { slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed };
  bareServed = await builtServed(SLUG, bare);
  vandenberg = { slug: SLUG, facts: vandenbergFacts(), proof: vandenbergProof() };
  vandenbergServed = await builtServed(SLUG, vandenberg);
  owned = { slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() };
  ownedServed = await builtServed(SLUG, owned);
}, 90_000);

/**
 * The clean version with the record's phone replaced. The version's facts
 * digest follows the record, so the read reaches the phone check rather than
 * stopping at facts_changed; the fixture replay itself cannot build without
 * a phone (contact-mismatch).
 */
function withoutPhone(phone: string): { noPhone: ProspectRecord; served: ServedSite } {
  const noPhone = { ...bare, facts: { ...bare.facts, phone } };
  return { noPhone, served: { ...bareServed, inputs: { ...bareServed.inputs!, factsSha256: factsDigest(noPhone.facts) } } };
}

/** A store that counts every write call and refuses none. */
function spyStore(inner: PublishStore = tempPublishStore()): { store: PublishStore; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    store: {
      ...inner,
      setState: async (slug, patch) => {
        writes.push(`setState:${patch.status}`);
        await inner.setState(slug, patch);
      },
      recordReview: async (slug, input) => {
        writes.push("recordReview");
        return await inner.recordReview(slug, input);
      },
      logEvent: async (slug, event) => {
        writes.push(`logEvent:${event.action}`);
        await inner.logEvent(slug, event);
      },
    },
  };
}

function deps(record: ProspectRecord, served: ServedSite, patch: Partial<OutreachDeps> = {}): OutreachDeps {
  return {
    live: true,
    store: tempPublishStore(),
    source: stubSource({ record, served }),
    subscription: async (s) => emptySubscription(s),
    factsGate: async () => ({ kind: "off" }),
    pause: async () => null,
    now: () => AT,
    ...patch,
  };
}

describe("publishReadiness: the dry run", () => {
  it("lists every current blocker for vandenberg, by code and path, and writes nothing to the store", async () => {
    const spy = spyStore();
    const r = await publishReadiness(SLUG, deps(vandenberg, vandenbergServed, { live: false, store: spy.store, factsGate: async () => ({ kind: "needs_confirmation", factsVersion: "v", rows: [] }) }));
    expect(r.path).toBe("outreach");
    expect(r.blockers.map((b) => b.code)).toEqual(["launch_hold", "plan_not_active", "facts_unconfirmed", "outreach_proof", "review_needed", "qa_blocked"]);
    expect(r.rules).toContain("INV-22 reviews-surface-provenance");
    for (const b of r.blockers) expect({ outreach: b.outreach, owner: b.owner }).toEqual(READINESS_APPLIES[b.code]);
    expect(r.outreachReady).toBe(false);
    expect(r.ownerReady).toBe(false);
    expect(spy.writes).toEqual([]);
    expect(await spy.store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
    expect(await spy.store.latestEvent(SLUG)).toBeNull();
  });

  it("writes no database row: every fake table count and the tenant row are unchanged", async () => {
    const db = fakeDb();
    await saveProspect(db, vandenberg);
    const before = { counts: db.counts(), tenant: await db.tenants.getBySlug(SLUG) };
    const r = await publishReadiness(SLUG, deps(vandenberg, vandenbergServed, { live: false, store: dbPublishStore(db) }));
    expect(r.blockers.map((b) => b.code)).toContain("launch_hold");
    expect(r.blockers.map((b) => b.code)).toContain("qa_blocked");
    expect(db.counts()).toEqual(before.counts);
    expect(await db.tenants.getBySlug(SLUG)).toEqual(before.tenant);
  });

  it("a clean unclaimed site with the hold off is ready for outreach and blocked only on the owner path", async () => {
    const r = await publishReadiness(SLUG, deps(bare, bareServed));
    expect(r.outreachReady).toBe(true);
    expect(r.ownerReady).toBe(false);
    expect(r.blockers.every((b) => !b.outreach)).toBe(true);
    expect(r.blockers.map((b) => b.code)).toEqual(["plan_not_active", "review_needed"]);
  });

  it("a claimed tenant takes the owner path, and outreach is blocked by the claim", async () => {
    const r = await publishReadiness(SLUG, deps(owned, ownedServed, { subscription: async (s) => activePlan(s) }));
    expect(r.path).toBe("owner");
    expect(r.blockers.map((b) => b.code)).toEqual(["owner_claimed", "outreach_proof", "review_needed"]);
    expect(r.outreachReady).toBe(false);
  });

  it("no dialable phone blocks both paths (#54)", async () => {
    const { noPhone, served } = withoutPhone("555");
    const r = await publishReadiness(SLUG, deps(noPhone, served));
    expect(r.blockers.find((b) => b.code === "no_phone")).toEqual({ code: "no_phone", outreach: true, owner: true });
  });
});

describe("publishOutreach", () => {
  it("is refused while PUBLISH_LIVE is false, before any read, and the tenant stays in preview", async () => {
    const spy = spyStore();
    const reads: string[] = [];
    const out = await publishOutreach(SLUG, ACTOR, deps(bare, bareServed, { live: false, store: spy.store, subscription: async (s) => (reads.push("sub"), emptySubscription(s)) }));
    expect(out).toEqual({ ok: false, reason: "launch_hold", rules: [] });
    expect(reads).toEqual([]);
    expect(spy.writes).toEqual(["logEvent:refused"]);
    expect(await spy.store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
  });

  it("the default reads the real PUBLISH_LIVE flag (true in this commit)", async () => {
    const { live: _ignored, ...rest } = deps(bare, bareServed);
    // Omitting `live` must follow launch-flags.ts. With PUBLISH_LIVE true, a
    // clean unclaimed site publishes the same way as deps(..., { live: true }).
    expect(await publishOutreach(SLUG, ACTOR, rest)).toEqual({ ok: true, publishedAt: AT.toISOString(), ref: "v1" });
  });

  it("publishes an unclaimed, gated site with no plan and no review, and records operator and cause", async () => {
    const d = deps(bare, bareServed);
    const out = await publishOutreach(SLUG, ACTOR, d);
    expect(out).toEqual({ ok: true, publishedAt: AT.toISOString(), ref: "v1" });
    expect(await d.store!.state(SLUG)).toEqual({ status: "live", publishedAt: AT.toISOString() });
    expect(await d.store!.latestEvent(SLUG)).toMatchObject({ action: "publish", result: OUTREACH_RESULT, actor: ACTOR, siteRef: "v1" });
    expect(await d.store!.latestReview(SLUG)).toBeNull();
  });

  it("refuses a claimed tenant even with a stale owner review on record, and writes no state", async () => {
    const d = deps(owned, ownedServed, { subscription: async (s) => activePlan(s, { state: "claimed" }) });
    expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { store: d.store!, source: d.source!, now: () => AT })).toBe("recorded");
    // The record moves on, so the review no longer matches the bytes.
    const moved = { ...owned, proof: { reviews: [] } as ProofFeed };
    const out = await publishOutreach(SLUG, ACTOR, { ...d, source: stubSource({ record: moved, served: await builtServed(SLUG, moved, "v2") }) });
    expect(out).toEqual({ ok: false, reason: "owner_claimed", rules: [] });
    expect((await d.store!.state(SLUG)).status).toBe("preview");
  });

  it("refuses reviews and ratings on an outreach site, and the QA gate's blockers", async () => {
    const withProof = await publishOutreach(SLUG, ACTOR, deps(owned, ownedServed));
    expect(withProof).toEqual({ ok: false, reason: "outreach_proof", rules: [] });
    const invented = await publishOutreach(SLUG, ACTOR, deps(vandenberg, vandenbergServed));
    expect(invented.ok).toBe(false);
  });

  it("refuses with no phone, an already live site, and a sample", async () => {
    const { noPhone, served } = withoutPhone("");
    expect(await publishOutreach(SLUG, ACTOR, deps(noPhone, served))).toMatchObject({ reason: "no_phone" });
    const d = deps(bare, bareServed);
    await publishOutreach(SLUG, ACTOR, d);
    expect(await publishOutreach(SLUG, ACTOR, d)).toMatchObject({ reason: "already_live" });
    expect(await publishOutreach("tessaloma-plumbing", ACTOR, d)).toMatchObject({ reason: "sample" });
  });
});

describe("Take offline causes", () => {
  it("operator_hold and owner_takedown_request move live to paused and log the cause; only a hold may go back up as outreach", async () => {
    for (const cause of ["operator_hold", "owner_takedown_request"] as const) {
      const d = deps(bare, bareServed);
      await publishOutreach(SLUG, ACTOR, d);
      expect(await unpublishTenant(SLUG, cause, ACTOR, { store: d.store!, now: () => AT })).toBe("unpublished");
      expect((await d.store!.state(SLUG)).status).toBe("paused");
      expect(await d.store!.latestEvent(SLUG, "unpublish")).toMatchObject({ result: cause, actor: ACTOR });
      expect(await unpublishTenant(SLUG, cause, ACTOR, { store: d.store! })).toBe("not_live");
      if (cause === "operator_hold") {
        expect((await publishOutreach(SLUG, ACTOR, d)).ok).toBe(true);
      } else {
        // A honored removal request: outreach never puts it back up; only the owner's path can.
        expect(await publishOutreach(SLUG, ACTOR, d)).toMatchObject({ ok: false, reason: "takedown_requested" });
        const r = await publishReadiness(SLUG, d);
        expect(r.blockers.find((b) => b.code === "takedown_requested")).toEqual({ code: "takedown_requested", outreach: true, owner: false });
        expect(r.outreachReady).toBe(false);
        expect((await d.store!.state(SLUG)).status).toBe("paused");
      }
    }
  });
});

describe("the take-down notice", () => {
  it("serves as outreach only while the last publish was outreach and nobody has paid", async () => {
    const d = deps(bare, bareServed);
    await publishOutreach(SLUG, ACTOR, d);
    expect(await servesAsOutreach(SLUG, { store: d.store!, subscription: async () => ({ state: "none" }) })).toBe(true);
    expect(await servesAsOutreach(SLUG, { store: d.store!, subscription: async () => ({ state: "claimed" }) })).toBe(true);
    expect(await servesAsOutreach(SLUG, { store: d.store!, subscription: async () => ({ state: "active" }) })).toBe(false);
    expect(await servesAsOutreach(SLUG, { store: tempPublishStore(), subscription: async () => ({ state: "none" }) })).toBe(false);
  });

  it("adds the notice before </body> with an escaped name and the control-host link", () => {
    const html = '<!doctype html><html><head><meta charset="utf-8"></head><body><main>x</main><footer>f</footer></body></html>';
    const out = withOutreachNotice(html, "Bob & <Sons>", "bob-roofing", { CONTROL_DOMAIN: "customerready.app" });
    expect(out).toContain("Bob &amp; &lt;Sons&gt;");
    expect(out).not.toContain("<Sons>");
    expect(out.indexOf('<aside class="outreach-note"')).toBeGreaterThan(out.indexOf("<footer>"));
    expect(out).toContain(`href="https://customerready.app/takedown/bob-roofing"`);
    expect(out).toContain(OUTREACH_NOTICE_COPY.ask);
    expect(takedownHref("bob-roofing", {})).toBe("https://customerready.app/takedown/bob-roofing");
    expect(withOutreachNotice("<p>no head</p>", "x", "y", {})).toBe("<p>no head</p>");
  });
});
