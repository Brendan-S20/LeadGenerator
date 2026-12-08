import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { confirmFacts, loadFactsGate, type FactsGateDeps } from "@/app/_lib/accounts/fact-confirm";
import { saveTownEvidence } from "@/app/_lib/accounts/town-evidence";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { galleryWorld } from "@/app/_lib/owner-gallery/testing";
import { serveWithTownPhoto } from "@/app/_lib/accounts/town-photo";
import { TOWN_PHOTO_MARK } from "@/lib/seo/town-evidence";
import { filesAttestationStore, recordConfirmation, type AttestationStore } from "./attestations";
import { buildCandidate } from "./candidate";
import { promoteFactDraft, type DraftPromoteDeps } from "./fact-draft";
import { paidFactsRefusal } from "./facts-confirmed";
import { factsDigest } from "./inputs";
import type { OwnerEnteredStore } from "./owner-entered-facts";
import { regenerateSite, type RegenerateDeps } from "./regenerate";
import { loadProspect, promoteServedSite, readFactDraft, readServedSite, recordRegenerateDiscard, saveProspect, writeFactDraft, writeStoredSite } from "./store";

/**
 * Issue #487: how a saved town entry reaches a paying owner's live site
 * (ADR-0041). Save, operator rebuild into a draft, owner confirms, promote.
 */

const SLUG = "vandenberg-roofing";
const PATH = "/areas/harper-woods";
const DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR"] as const;
let dir: string;
let store: AttestationStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-town-draft-"));
  for (const k of DIRS) process.env[k] = join(dir, k);
  store = filesAttestationStore(join(dir, "facts"));
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of DIRS) delete process.env[k];
});

const kk6: RegenerateDeps["factsConfirmation"] = (slug, facts) =>
  paidFactsRefusal(slug, facts, { enabled: true, subscriptionState: async () => "active", store });
const mail = { send: async () => undefined };
const owner = { claimed: async () => true, recipient: async () => "owner@vandenberg.test", siteLink: async () => `https://${SLUG}.customerready.app/` };
const served = {
  prospect: (s: string) => loadProspect(s),
  readServed: (s: string) => readServedSite(s),
  promote: (s: string, args: Parameters<typeof promoteServedSite>[1]) => promoteServedSite(s, args),
};
const promoteDeps: DraftPromoteDeps = { ...served, ...owner, readDraft: (s) => readFactDraft(s), email: mail, replyTo: "help@customerready.test", factsConfirmation: kk6 };
const gateDeps = (): FactsGateDeps => ({ enabled: true, draftsEnabled: true, store, promoteDraft: (s) => promoteFactDraft(s, promoteDeps) });
const paths = async () => (await readServedSite(SLUG))!.inputs!.plan.pages.map((p) => p.path);

describe("a paying Growth owner saves a town entry", () => {
  it("keeps the live site until they confirm the rebuilt draft, then serves the town page", async () => {
    await overwriteSubscription(activePlan(SLUG, { tier: "growth" }));
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    const record = (await loadProspect(SLUG))!;
    const built = await buildCandidate({ slug: SLUG, record, stockPort: null, channel: "fixture-replay", startedAt: new Date(), tier: "growth" });
    if (built.status !== "built") throw new Error("the fixture should build");
    await writeStoredSite(SLUG, built.site);
    await recordConfirmation(SLUG, { facts: record.facts, factsVersion: factsDigest(record.facts), actor: "acct_1", wording: "These facts are right." }, store);

    const entry = townEntry("Harper Woods");
    const saved = await saveTownEvidence(
      SLUG,
      { town: entry.town, job: entry.job, detail: entry.detail, review: entry.review.body, author: entry.review.author, rating: "5", attested: true, accountId: "acct_1" },
      { store: { insert: async () => [] } as unknown as OwnerEnteredStore, loadPack: async () => "trades_replacement" },
    );
    expect(saved).toEqual({ kind: "saved" });
    // No confirm step yet: nothing has been built from the new facts.
    expect(await loadFactsGate(SLUG, gateDeps())).toEqual({ kind: "unavailable", reason: "site_out_of_date" });

    const outcome = await regenerateSite(SLUG, {
      ...served,
      ...owner,
      recordDiscard: (s, d) => recordRegenerateDiscard(s, d),
      firstGeneration: async () => {
        throw new Error("a served site never takes the first generation path");
      },
      email: mail,
      replyTo: "help@customerready.test",
      channel: () => "fixture-replay",
      stockPort: null,
      factsConfirmation: kk6,
      writeDraft: (s, d) => writeFactDraft(s, d),
      draftsEnabled: true,
    });
    expect(outcome).toMatchObject({ kind: "drafted" });
    expect(await paths()).not.toContain(PATH);
    const gate = await loadFactsGate(SLUG, gateDeps());
    expect(gate).toMatchObject({ kind: "needs_confirmation", draft: true });
    expect(gate.kind === "needs_confirmation" && gate.rows.map((r) => r.key)).toContain("townEvidence");

    const factsVersion = factsDigest((await loadProspect(SLUG))!.facts);
    expect(await confirmFacts(SLUG, { factsVersion, attested: true, accountId: "acct_1" }, gateDeps())).toEqual({ ok: true, published: "promoted" });
    expect(await paths()).toContain(PATH);
  });
});

const rebuild = () =>
  regenerateSite(SLUG, {
    ...served,
    ...owner,
    recordDiscard: (s, d) => recordRegenerateDiscard(s, d),
    firstGeneration: async () => {
      throw new Error("a served site never takes the first generation path");
    },
    email: mail,
    replyTo: "help@customerready.test",
    channel: () => "fixture-replay",
    stockPort: null,
    factsConfirmation: kk6,
    writeDraft: (s, d) => writeFactDraft(s, d),
    draftsEnabled: true,
  });

describe("a paying owner picks a photo for a live town page", () => {
  it("shows no photo until they confirm it, lists it in the confirm step, then shows it as a photo from the town", async () => {
    const entry = townEntry("Harper Woods");
    await overwriteSubscription(activePlan(SLUG, { tier: "growth" }));
    await saveProspect({ slug: SLUG, facts: { ...vandenbergFacts(), townEvidence: [entry] }, proof: ownerSuppliedProof() });
    const record = (await loadProspect(SLUG))!;
    const built = await buildCandidate({ slug: SLUG, record, stockPort: null, channel: "fixture-replay", startedAt: new Date(), tier: "growth" });
    if (built.status !== "built") throw new Error("the fixture should build");
    await writeStoredSite(SLUG, built.site);
    await recordConfirmation(SLUG, { facts: record.facts, factsVersion: factsDigest(record.facts), actor: "acct_1", wording: "These facts are right." }, store);
    const live = async () => (await readServedSite(SLUG))!.pages[PATH]!;
    expect(await live()).not.toMatch(TOWN_PHOTO_MARK);

    const w = galleryWorld();
    const photo = w.photo(SLUG, "job_after_1");
    const serveDeps = { tables: () => w.tables, held: async () => new Set<string>() };
    const saved = await saveTownEvidence(
      SLUG,
      { town: entry.town, job: entry.job, detail: entry.detail, review: entry.review.body, author: entry.review.author, rating: "5", attested: true, accountId: "acct_1", photo },
      { store: { insert: async () => [] } as unknown as OwnerEnteredStore, loadPack: async () => "trades_replacement", photoTables: () => w.tables, held: async () => new Set() },
    );
    expect(saved).toEqual({ kind: "saved" });
    // Saved but not confirmed: the live page names no photo, so none is served.
    expect(await live()).not.toMatch(TOWN_PHOTO_MARK);
    expect(await serveWithTownPhoto(await live(), SLUG, PATH, serveDeps)).not.toContain("town-photo");

    expect(await rebuild()).toMatchObject({ kind: "drafted" });
    expect(await live()).not.toMatch(TOWN_PHOTO_MARK);
    const gate = await loadFactsGate(SLUG, gateDeps());
    if (gate.kind !== "needs_confirmation") throw new Error("the draft should need confirmation");
    const town = gate.rows.find((r) => r.key === "townEvidence");
    expect(JSON.stringify(town)).toContain(`Harper Woods, a photo from Harper Woods: your approved photo ref ${photo.slice(0, 8)}`);

    const factsVersion = factsDigest((await loadProspect(SLUG))!.facts);
    expect(await confirmFacts(SLUG, { factsVersion, attested: true, accountId: "acct_1" }, gateDeps())).toEqual({ ok: true, published: "promoted" });
    const html = await serveWithTownPhoto(await live(), SLUG, PATH, serveDeps);
    expect(html).toContain(`/_media/${photo}/`);
    expect(html).toContain("<figcaption>Photo from Harper Woods</figcaption>");
    expect(html).not.toMatch(TOWN_PHOTO_MARK);
  });
});
