import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { confirmFacts, loadFactsGate, type FactsGateDeps } from "@/app/_lib/accounts/fact-confirm";
import { saveTownEvidence } from "@/app/_lib/accounts/town-evidence";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { livePublishDeps } from "@/app/_lib/publish/republish";
import { confirmReview } from "@/app/_lib/publish/review";
import { publishStore } from "@/app/_lib/publish/store";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { filesAttestationStore, recordConfirmation, type AttestationStore } from "@/app/_lib/sites/attestations";
import { promoteFactDraft, type DraftPromoteDeps } from "@/app/_lib/sites/fact-draft";
import { paidFactsRefusal } from "@/app/_lib/sites/facts-confirmed";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { OwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { regenerateSite, type RegenerateDeps } from "@/app/_lib/sites/regenerate";
import { loadProspect, promoteServedSite, readFactDraft, readServedSite, recordRegenerateDiscard, saveProspect, writeFactDraft } from "@/app/_lib/sites/store";
import { installMemoryTakedownRequestsForTests } from "@/app/_lib/takedown/memory";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { installMemoryCommandServiceForTests, memoryCommandService } from "@/app/_lib/command-service/memory";
import { defaultNoticePageDeps, noticeResponse } from "@/app/_lib/leads/notice-page";
import { LEAD_BASE_FIELDS } from "@/lib/schemas/lead";
import { inMemoryLeadStore } from "@/app/_lib/leads/store";
import { publicSiteServes, visitorBusiness } from "@/app/_lib/sites/published-facts";
import { withServedFacts } from "@/app/_lib/sites/served-facts";
import { PRACTICE_AREAS } from "@/lib/schemas/site";
import * as filesStore from "@/app/_lib/sites/files";
import { GET } from "./route";

/**
 * Issue #520, files mode end to end through the public route: a published
 * paying site stays up, on the version it published, while the owner saves a
 * fact change, while the rebuilt draft waits, and after they confirm it,
 * when the confirmed version is published with the swap.
 */

vi.mock("@/app/_lib/command-service/flag", () => ({ COMMAND_SERVICE_ENABLED: true }));
vi.mock("@/app/_lib/domains/serving", () => ({ customDomainStillServes: async () => "serve" }));
vi.mock("@/app/_lib/ops/domains", () => ({ tenantDomainForOps: async () => null, listTenantDomains: async () => null }));

const SLUG = "vandenberg-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-11-10T20:00:00.000Z");
const TOWN_PATH = "/areas/harper-woods";
const DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"] as const;
let dir: string;
let store: AttestationStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-facts-change-route-"));
  for (const k of DIRS) process.env[k] = join(dir, k);
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  store = filesAttestationStore(join(dir, "facts"));
  installMemoryTakedownRequestsForTests(null);
  installMemoryCommandServiceForTests(null);
  useFixtureModels();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of [...DIRS, "PREVIEW_SHARE_SECRET"]) delete process.env[k];
  installMemoryTakedownRequestsForTests(null);
});

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const published = (path: string) =>
  GET(
    new NextRequest(new URL(`http://${HOST}${path}`), {
      headers: new Headers({ host: HOST, "x-northlight-host": HOST, "x-northlight-slug": SLUG, [INDEXABLE_HEADER]: "1" }),
    }),
    params(path),
  );

const kk6: RegenerateDeps["factsConfirmation"] = (slug, facts) => paidFactsRefusal(slug, facts, { enabled: true, subscriptionState: async () => "active", store });
const mail = { send: async () => undefined };
const owner = { claimed: async () => true, recipient: async () => "owner@vandenberg.test", siteLink: async () => `https://${HOST}/` };
const served = {
  prospect: (s: string) => loadProspect(s),
  readServed: (s: string) => readServedSite(s),
  promote: (s: string, args: Parameters<typeof promoteServedSite>[1]) => promoteServedSite(s, args),
};
const promoteDeps = (live: DraftPromoteDeps["livePublish"] = livePublishDeps()): DraftPromoteDeps => ({
  ...served,
  ...owner,
  readDraft: (s) => readFactDraft(s),
  email: mail,
  replyTo: "help@customerready.test",
  factsConfirmation: kk6,
  ...(live ? { livePublish: live } : {}),
});
const gateDeps = (deps: DraftPromoteDeps = promoteDeps()): FactsGateDeps => ({ enabled: true, draftsEnabled: true, store, promoteDraft: (s) => promoteFactDraft(s, deps) });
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

/** A Growth site with no town entry, its facts confirmed, reviewed and published. */
async function seedLive(tier: "growth" | "command" = "growth"): Promise<void> {
  await overwriteSubscription(activePlan(SLUG, { tier }));
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
  const facts = (await loadProspect(SLUG))!.facts;
  await recordConfirmation(SLUG, { facts, factsVersion: factsDigest(facts), actor: "acct_alpha", wording: "These facts are right." }, store);
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  const out = await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
  expect(out).toMatchObject({ ok: true });
}

async function saveTownEntry(): Promise<void> {
  const e = townEntry("Harper Woods");
  const saved = await saveTownEvidence(
    SLUG,
    { town: e.town, job: e.job, detail: e.detail, review: e.review.body, author: e.review.author, rating: "5", attested: true, accountId: "acct_alpha" },
    { store: { insert: async () => [] } as unknown as OwnerEnteredStore, loadPack: async () => "trades_replacement" },
  );
  expect(saved).toEqual({ kind: "saved" });
}

const confirmNow = async (deps?: DraftPromoteDeps) => {
  const factsVersion = factsDigest((await loadProspect(SLUG))!.facts);
  return confirmFacts(SLUG, { factsVersion, attested: true, accountId: "acct_alpha" }, gateDeps(deps));
};

/** Makes the served version look stored before #520: its inputs carry no `builtFacts`. */
function dropBuiltFacts(): void {
  const file = join(dir, "NORTHLIGHT_SITES_DIR", SLUG, "inputs.json");
  const { builtFacts: _gone, ...inputs } = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify(inputs), "utf8");
}

describe("a published paying site through a fact change (issue #520)", () => {
  it("stays 200 on its published version through save and draft, then serves the confirmed version, published with the swap", async () => {
    await seedLive();
    const job = townEntry("Harper Woods").job;
    const before = await published("/");
    expect(before.status).toBe(200);
    const liveHome = await before.text();
    expect(liveHome).not.toContain(job);

    // Saved, not confirmed: the live version still serves, without the new words.
    await saveTownEntry();
    const saved = await published("/");
    expect(saved.status).toBe(200);
    expect(await saved.text()).toBe(liveHome);
    expect((await published(TOWN_PATH)).status).toBe(404);

    // The rebuilt draft waits: still the live version.
    expect(await rebuild()).toMatchObject({ kind: "drafted" });
    expect(await loadFactsGate(SLUG, gateDeps())).toMatchObject({ kind: "needs_confirmation", draft: true });
    const drafted = await published("/");
    expect(drafted.status).toBe(200);
    expect(await drafted.text()).toBe(liveHome);
    expect((await published(TOWN_PATH)).status).toBe(404);

    // Confirmed: the draft is swapped in and published, no outage.
    expect(await confirmNow()).toEqual({ ok: true, published: "promoted" });
    const after = await published("/");
    expect(after.status).toBe(200);
    const town = await published(TOWN_PATH);
    expect(town.status).toBe(200);
    expect(await town.text()).toContain(job);
    const ref = (await readServedSite(SLUG))!.ref;
    expect((await publishStore().latestEvent(SLUG, "publish"))?.siteRef).toBe(ref);

    // Publish again is not needed, and the site stays up either way.
    expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: false, reason: "already_live" });
    expect((await published("/")).status).toBe(200);
  });

  it("keeps the live version serving when the confirmed draft does not pass the publish gate", async () => {
    await seedLive();
    const liveHome = await (await published("/")).text();
    const liveRef = (await readServedSite(SLUG))!.ref;
    await saveTownEntry();
    expect(await rebuild()).toMatchObject({ kind: "drafted" });

    const blocked = promoteDeps({ ...livePublishDeps(), passes: async () => false });
    expect(await confirmNow(blocked)).toEqual({ ok: true, published: "not_promoted" });
    expect((await readServedSite(SLUG))!.ref).toBe(liveRef);
    const res = await published("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(liveHome);
    expect((await published(TOWN_PATH)).status).toBe(404);
  });

  it("never serves the newer facts before they are confirmed, and the review step still refuses them", async () => {
    await seedLive();
    await saveTownEntry();
    expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("no_site");
    const html = await (await published("/")).text();
    expect(html).not.toContain(townEntry("Harper Woods").job);
  });

  it("keeps every public page on the published facts: a saved, unconfirmed name and phone reach neither /privacy nor the home page", async () => {
    await seedLive();
    const old = (await loadProspect(SLUG))!.facts;
    const livePrivacy = await (await published("/privacy")).text();
    expect(livePrivacy).toContain(old.displayName.replace(/&/g, "&amp;"));
    const record = (await loadProspect(SLUG))!;
    await saveProspect({ ...record, facts: { ...record.facts, displayName: "Unconfirmed Name Roofing", phone: "(313) 555-0199" } });

    for (const path of ["/", "/privacy", "/terms"]) {
      const res = await published(path);
      const html = await res.text();
      expect(html, path).not.toContain("Unconfirmed Name Roofing");
      expect(html, path).not.toContain("555-0199");
    }
    const privacy = await published("/privacy");
    expect(privacy.status).toBe(200);
    expect(await privacy.text()).toBe(livePrivacy);
  });

  it("keeps a Command site's ad landing page 200 through save, draft and confirm", async () => {
    const GO = "/go/roof-repair-st-clair-shores";
    await seedLive("command");
    await memoryCommandService().addLandingPage(SLUG, { path: GO, serviceName: "Roof repair", areaName: "St. Clair Shores", requestNote: "Spring ads", by: "ops:1", at: AT });
    const live = await published(GO);
    expect(live.status).toBe(200);
    const liveHtml = await live.text();

    await saveTownEntry();
    const saved = await published(GO);
    expect(saved.status).toBe(200);
    expect(await saved.text()).toBe(liveHtml);

    expect(await rebuild()).toMatchObject({ kind: "drafted" });
    expect((await published(GO)).status).toBe(200);

    expect(await confirmNow()).toEqual({ ok: true, published: "promoted" });
    expect((await published(GO)).status).toBe(200);
  });

  it("tells the owner it did not publish when the publish row is not written after the swap", async () => {
    await seedLive();
    await saveTownEntry();
    expect(await rebuild()).toMatchObject({ kind: "drafted" });
    const failing = promoteDeps({
      ...livePublishDeps(),
      publish: async () => {
        throw new Error("publish row not written");
      },
    });
    expect(await confirmNow(failing)).toEqual({ ok: true, published: "not_promoted" });
  });

  it("keeps the quote form's notice and result pages on the published name and phone", async () => {
    await seedLive();
    const record = (await loadProspect(SLUG))!;
    await saveProspect({ ...record, facts: { ...record.facts, displayName: "Unconfirmed Name Roofing", phone: "(313) 555-0199" } });

    const live = { live: true as const, slug: SLUG, pack: "trades_replacement" as const, fields: [...LEAD_BASE_FIELDS], secret: "k".repeat(40), store: inMemoryLeadStore() };
    const notice = await noticeResponse(SLUG, { ...defaultNoticePageDeps("public"), state: async () => live });
    expect(notice.status).toBe(200);
    const html = await notice.text();
    expect(html).toContain(record.facts.displayName.replace(/&/g, "&amp;"));
    expect(html).not.toContain("Unconfirmed Name Roofing");
    expect(html).not.toContain("555-0199");
    // The POST routes' visitor-facing business (and its consent version) take the same answer.
    expect(await visitorBusiness(SLUG)).toEqual({ name: record.facts.displayName, phone: record.facts.phone ?? null });
  });

  it("pins the confirmed facts but keeps the routing-only practice area current", async () => {
    await seedLive();
    const record = (await loadProspect(SLUG))!;
    const area = PRACTICE_AREAS[0];
    await saveProspect({ ...record, facts: { ...record.facts, displayName: "Unconfirmed Name Roofing", practiceArea: area } });
    const seen = await withServedFacts(SLUG, record.facts, async () => (await loadProspect(SLUG))!.facts);
    expect(seen.displayName).toBe(record.facts.displayName);
    expect(seen.practiceArea).toBe(area);
    await expect(withServedFacts(SLUG, record.facts, () => saveProspect(record))).rejects.toThrow(/refusing to write/);
  });
});

describe("a version stored before #520 (no builtFacts) through a fact change", () => {
  it("stays 200 on its published version through save and draft, then serves the confirmed version", async () => {
    await seedLive();
    dropBuiltFacts();
    expect((await readServedSite(SLUG))!.inputs!.builtFacts).toBeUndefined();
    const published0 = (await loadProspect(SLUG))!.facts;
    const job = townEntry("Harper Woods").job;
    const before = await published("/");
    expect(before.status).toBe(200);
    const liveHome = await before.text();

    // Saved, not confirmed: the save records the published facts on the served version first.
    await saveTownEntry();
    expect((await readServedSite(SLUG))!.inputs!.builtFacts).toEqual(published0);
    expect(await publicSiteServes(SLUG)).toBe(true);
    for (const path of ["/", "/privacy"]) expect((await published(path)).status, path).toBe(200);
    expect(await (await published("/")).text()).toBe(liveHome);
    expect((await published(TOWN_PATH)).status).toBe(404);

    // The rebuilt draft waits: still the live version.
    expect(await rebuild()).toMatchObject({ kind: "drafted" });
    const drafted = await published("/");
    expect(drafted.status).toBe(200);
    expect(await drafted.text()).toBe(liveHome);

    // Confirmed: the new version serves, no 404 and no 503.
    expect(await confirmNow()).toEqual({ ok: true, published: "promoted" });
    for (const path of ["/", "/privacy"]) expect((await published(path)).status, path).toBe(200);
    const town = await published(TOWN_PATH);
    expect(town.status).toBe(200);
    expect(await town.text()).toContain(job);
  });

  it("keeps the name and phone saved over it off every public page", async () => {
    await seedLive();
    dropBuiltFacts();
    const record = (await loadProspect(SLUG))!;
    await saveProspect({ ...record, facts: { ...record.facts, displayName: "Unconfirmed Name Roofing", phone: "(313) 555-0199" } });
    for (const path of ["/", "/privacy", "/terms"]) {
      const res = await published(path);
      if (path !== "/terms") expect(res.status, path).toBe(200);
      const html = await res.text();
      expect(html, path).not.toContain("Unconfirmed Name Roofing");
      expect(html, path).not.toContain("555-0199");
    }
  });

  it("records nothing when the save does not change the published facts", async () => {
    await seedLive();
    dropBuiltFacts();
    await saveProspect((await loadProspect(SLUG))!);
    expect((await readServedSite(SLUG))!.inputs!.builtFacts).toBeUndefined();
    expect((await published("/")).status).toBe(200);
  });

  it("reports the site not served when facts reached the record some other way, so /account does not call it public", async () => {
    await seedLive();
    dropBuiltFacts();
    expect(await publicSiteServes(SLUG)).toBe(true);
    const record = (await loadProspect(SLUG))!;
    // A write below the store (a hand edit, an old deploy): no builtFacts were recorded.
    filesStore.saveProspect({ ...record, facts: { ...record.facts, displayName: "Unconfirmed Name Roofing" } }, { prospectsRoot: join(dir, "NORTHLIGHT_PROSPECTS_DIR"), sitesRoot: join(dir, "NORTHLIGHT_SITES_DIR") });
    expect((await published("/")).status).toBe(404);
    expect(await publicSiteServes(SLUG)).toBe(false);
  });
});
