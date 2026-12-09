import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { confirmFacts, loadFactsGate, type FactsGateDeps } from "@/app/_lib/accounts/fact-confirm";
import { draftPending } from "@/app/_lib/accounts/fact-confirm-gate";
import { publishStore } from "@/app/_lib/publish/store";
import { unpublishTenant } from "@/app/_lib/publish/publish";
import { filesAttestationStore, recordConfirmation, type AttestationStore } from "./attestations";
import { buildCandidate, type Candidate, type CandidateRequest } from "./candidate";
import { draftIsCurrent, factDraftStatus, promoteFactDraft, type DraftPromoteDeps } from "./fact-draft";
import { paidFactsRefusal } from "./facts-confirmed";
import { factsDigest } from "./inputs";
import { regenerateSite, type RegenerateDeps } from "./regenerate";
import {
  loadProspect,
  promoteServedSite,
  readFactDraft,
  readRegenerateDiscard,
  readServedSite,
  recordRegenerateDiscard,
  saveProspect,
  writeFactDraft,
  writeStoredSite,
  type StoreRoots,
} from "./store";

/**
 * Paid-tenant fact edits, rebuild-first unpublished (docs/03 INV-9, ruled
 * 2026-10-29, Option 1; ADR-0041), end to end over the real store in either
 * backend and the real pipeline on the vandenberg fixture replay:
 *
 *   paid edit -> regenerate writes an unpublished draft (live unchanged) ->
 *   /account shows the draft's facts (not site_out_of_date) -> KK6-F5 still
 *   refuses the promote before the owner confirms -> the owner confirms ->
 *   the draft is promoted and the live site swaps.
 *
 * And the failure path: a draft that fails its gate is a discard, the live
 * site stays, and the owner is not asked to confirm.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ACCOUNT = "acct_aaaaaaaaaaaaaaaaaaaaaaaa";

let dir: string;
let roots: StoreRoots;
let store: AttestationStore;
let sent: EmailMessage[];
let state: SubscriptionState;
let savedPublishDir: string | undefined;

useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-fact-draft-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  store = filesAttestationStore(join(dir, "facts"));
  savedPublishDir = process.env.NORTHLIGHT_PUBLISH_DIR;
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  sent = [];
  state = "active";
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (savedPublishDir === undefined) delete process.env.NORTHLIGHT_PUBLISH_DIR;
  else process.env.NORTHLIGHT_PUBLISH_DIR = savedPublishDir;
});

const baseFacts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
/** The operator's edit: different Sunday hours, which the contact page states. */
const edited = (): BusinessFacts => {
  const facts = baseFacts();
  return { ...facts, hours: { ...facts.hours, sun: "by appointment" } };
};

const kk6 = (slug: string, facts: BusinessFacts) => paidFactsRefusal(slug, facts, { enabled: true, subscriptionState: async () => state, store });

/** A paying customer whose live site was built from facts the owner confirmed. */
async function paidAndLive(slug: string): Promise<void> {
  await saveProspect({ slug, facts: baseFacts(), proof: proof() }, roots);
  const record = (await loadProspect(slug, roots))!;
  const built = await buildCandidate({ slug, record, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
  if (built.status !== "built") throw new Error("the fixture should build");
  await writeStoredSite(slug, built.site, roots);
  await recordConfirmation(slug, { facts: record.facts, factsVersion: factsDigest(record.facts), actor: ACCOUNT, wording: "These facts are right." }, store);
}

/** The ops fact edit's effect on the record: new facts, no confirmation. */
async function operatorEdits(slug: string): Promise<void> {
  const record = (await loadProspect(slug, roots))!;
  await saveProspect({ ...record, facts: edited() }, roots);
}

function regenerateDeps(over: Partial<RegenerateDeps> = {}): RegenerateDeps {
  return {
    prospect: (s) => loadProspect(s, roots),
    readServed: (s) => readServedSite(s, roots),
    promote: (s, args) => promoteServedSite(s, args, roots),
    recordDiscard: (s, d) => recordRegenerateDiscard(s, d, roots),
    firstGeneration: async () => {
      throw new Error("a served site never takes the first generation path");
    },
    claimed: async () => true,
    recipient: async () => "owner@vandenberg.test",
    siteLink: async (s) => `https://${s}.customerready.app/`,
    email: { send: async (m) => void sent.push(m) },
    replyTo: "help@customerready.test",
    channel: () => "fixture-replay",
    stockPort: null,
    factsConfirmation: kk6,
    writeDraft: (s, d) => writeFactDraft(s, d, roots),
    draftsEnabled: true,
    ...over,
  };
}

function promoteDeps(): DraftPromoteDeps {
  return {
    prospect: (s) => loadProspect(s, roots),
    readServed: (s) => readServedSite(s, roots),
    readDraft: (s) => readFactDraft(s, roots),
    promote: (s, args) => promoteServedSite(s, args, roots),
    claimed: async () => true,
    recipient: async () => "owner@vandenberg.test",
    siteLink: async (s) => `https://${s}.customerready.app/`,
    email: { send: async (m) => void sent.push(m) },
    replyTo: "help@customerready.test",
    factsConfirmation: kk6,
  };
}

function gateDeps(): FactsGateDeps {
  return {
    enabled: true,
    draftsEnabled: true,
    store,
    loadProspect: (s) => loadProspect(s, roots),
    readServedSite: (s) => readServedSite(s, roots),
    readFactDraft: (s) => readFactDraft(s, roots),
    promoteDraft: (s) => promoteFactDraft(s, promoteDeps()),
  };
}

describe("a paid fact edit: draft, confirm against the draft, promote", () => {
  it.each(["active", "past_due", "canceled"] as const)("%s: the live site keeps the confirmed build until the owner confirms, then swaps", async (paid) => {
    state = paid;
    const slug = `paid-${paid.replace("_", "-")}-roofing`;
    await paidAndLive(slug);
    const live = (await readServedSite(slug, roots))!;
    expect((await loadFactsGate(slug, gateDeps())).kind).toBe("confirmed");

    await operatorEdits(slug);
    const newVersion = factsDigest(edited());
    // The live site is untouched by the edit, and the confirm step has no site of the new facts yet.
    expect((await readServedSite(slug, roots))!.ref).toBe(live.ref);
    expect(await loadFactsGate(slug, gateDeps())).toEqual({ kind: "unavailable", reason: "site_out_of_date" });

    // The rebuild writes an unpublished draft; nothing served changes and nobody is emailed.
    const outcome = await regenerateSite(slug, regenerateDeps());
    expect(outcome).toMatchObject({ kind: "drafted", basedOn: live.ref });
    const servedNow = (await readServedSite(slug, roots))!;
    expect(servedNow.ref).toBe(live.ref);
    expect(servedNow.pages).toEqual(live.pages);
    expect(servedNow.inputs?.factsSha256).toBe(live.inputs?.factsSha256);
    expect(sent).toEqual([]);
    const draft = await readFactDraft(slug, roots);
    expect(draftIsCurrent(draft, servedNow, newVersion)).toBe(true);
    expect(draft!.pages).not.toEqual(live.pages);

    // /account checks the draft's facts, not the live site's.
    const gate = await loadFactsGate(slug, gateDeps());
    expect(gate).toMatchObject({ kind: "needs_confirmation", factsVersion: newVersion, draft: true });
    expect(gate).not.toHaveProperty("factsUnchanged");
    expect(draftPending(gate)).toBe(true);

    // KK6-F5 still blocks the promote without the owner's confirmation.
    expect(await promoteFactDraft(slug, promoteDeps())).toEqual({ kind: "refused", reason: "facts_unconfirmed" });
    expect((await readServedSite(slug, roots))!.ref).toBe(live.ref);

    // The owner confirms against the draft; the draft is promoted.
    const result = await confirmFacts(slug, { factsVersion: newVersion, attested: true, accountId: ACCOUNT }, gateDeps());
    expect(result).toEqual({ ok: true, published: "promoted" });
    const swapped = (await readServedSite(slug, roots))!;
    expect(swapped.ref).not.toBe(live.ref);
    expect(swapped.pages).toEqual(draft!.pages);
    expect(swapped.inputs?.factsSha256).toBe(newVersion);
    expect(swapped.generation.channel).toBe("fixture-replay");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("owner@vandenberg.test");

    // The step is back to a plain confirmed state, and the old draft is stale.
    const after = await loadFactsGate(slug, gateDeps());
    expect(after).toMatchObject({ kind: "confirmed", factsVersion: newVersion });
    expect(draftPending(after)).toBe(false);
    expect(draftIsCurrent(await readFactDraft(slug, roots), swapped, newVersion)).toBe(false);
  });

  it("a confirmation the promote cannot land still stands, the live site stays, and the owner can publish again", async () => {
    const slug = "retry-roofing";
    await paidAndLive(slug);
    const live = (await readServedSite(slug, roots))!;
    await operatorEdits(slug);
    await regenerateSite(slug, regenerateDeps());
    const newVersion = factsDigest(edited());

    const flaky = { ...gateDeps(), promoteDraft: async () => ({ kind: "stale" as const }) };
    expect(await confirmFacts(slug, { factsVersion: newVersion, attested: true, accountId: ACCOUNT }, flaky)).toEqual({ ok: true, published: "not_promoted" });
    expect((await readServedSite(slug, roots))!.ref).toBe(live.ref);
    expect(await loadFactsGate(slug, gateDeps())).toMatchObject({ kind: "confirmed", draft: true });

    // "Publish the New Version" posts the same confirm: already confirmed, it promotes.
    expect(await confirmFacts(slug, { factsVersion: newVersion, attested: false, accountId: ACCOUNT }, gateDeps())).toEqual({
      ok: true,
      published: "promoted",
    });
    expect((await readServedSite(slug, roots))!.inputs?.factsSha256).toBe(newVersion);
  });

  it("a draft built beside another served version is stale: never confirmed against, never promoted", async () => {
    const slug = "stale-draft-roofing";
    await paidAndLive(slug);
    await operatorEdits(slug);
    await regenerateSite(slug, regenerateDeps());
    const draft = (await readFactDraft(slug, roots))!;
    expect(draftIsCurrent(draft, { ref: "another-version" }, factsDigest(edited()))).toBe(false);
    // A second edit after the draft: the draft's facts are no longer the record's.
    const record = (await loadProspect(slug, roots))!;
    await saveProspect({ ...record, facts: { ...record.facts, hours: { ...record.facts.hours, sat: "closed" } } }, roots);
    expect(await loadFactsGate(slug, gateDeps())).toEqual({ kind: "unavailable", reason: "site_out_of_date" });
    expect(await promoteFactDraft(slug, promoteDeps())).toEqual({ kind: "refused", reason: "draft_stale" });
  });
});

describe("issue #520: unconfirmed facts the live site was built from, unchanged", () => {
  /** A paying customer whose live site states the facts on record, which the owner never confirmed. */
  async function paidLiveUnconfirmed(slug: string): Promise<void> {
    await saveProspect({ slug, facts: baseFacts(), proof: proof() }, roots);
    const record = (await loadProspect(slug, roots))!;
    const built = await buildCandidate({ slug, record, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
    if (built.status !== "built") throw new Error("the fixture should build");
    await writeStoredSite(slug, built.site, roots);
  }

  it("with no draft, the step asks as before and marks no draft (the paid page keeps it off)", async () => {
    const slug = "unconfirmed-nodraft-roofing";
    await paidLiveUnconfirmed(slug);
    const gate = await loadFactsGate(slug, gateDeps());
    expect(gate.kind).toBe("needs_confirmation");
    expect(draftPending(gate)).toBe(false);
  });

  it("a rebuild's current draft of the same facts is offered, and confirming promotes it with no new build", async () => {
    const slug = "unconfirmed-draft-roofing";
    await paidLiveUnconfirmed(slug);
    const live = (await readServedSite(slug, roots))!;
    const version = factsDigest(baseFacts());
    expect(live.inputs?.factsSha256).toBe(version);

    expect(await regenerateSite(slug, regenerateDeps())).toMatchObject({ kind: "drafted", basedOn: live.ref });
    const draft = (await readFactDraft(slug, roots))!;
    expect(draftIsCurrent(draft, live, version)).toBe(true);

    const gate = await loadFactsGate(slug, gateDeps());
    expect(gate).toMatchObject({ kind: "needs_confirmation", factsVersion: version, draft: true, factsUnchanged: true });
    expect(draftPending(gate)).toBe(true);

    expect(await confirmFacts(slug, { factsVersion: version, attested: true, accountId: ACCOUNT }, gateDeps())).toEqual({
      ok: true,
      published: "promoted",
    });
    const swapped = (await readServedSite(slug, roots))!;
    expect(swapped.ref).not.toBe(live.ref);
    expect(swapped.pages).toEqual(draft.pages);
    const after = await loadFactsGate(slug, gateDeps());
    expect(after).toMatchObject({ kind: "confirmed", factsVersion: version });
    expect(draftPending(after)).toBe(false);
  });

  it("a draft read that fails leaves the step as it was without a draft", async () => {
    const slug = "unconfirmed-readfail-roofing";
    await paidLiveUnconfirmed(slug);
    await regenerateSite(slug, regenerateDeps());
    const failing = {
      ...gateDeps(),
      readFactDraft: async () => {
        throw new Error("store down");
      },
    };
    const gate = await loadFactsGate(slug, failing);
    expect(gate.kind).toBe("needs_confirmation");
    expect(draftPending(gate)).toBe(false);
  });

  it("with drafts off, the draft is not read or offered", async () => {
    const slug = "unconfirmed-off-roofing";
    await paidLiveUnconfirmed(slug);
    await regenerateSite(slug, regenerateDeps());
    const gate = await loadFactsGate(slug, { ...gateDeps(), draftsEnabled: false });
    expect(draftPending(gate)).toBe(false);
  });
});

describe("a canceled tenant taken offline stays offline (ADR-0041 decision 7)", () => {
  it("confirm and promote swap the served version only; the publish status stays off live", async () => {
    state = "canceled";
    const slug = "offline-roofing";
    await paidAndLive(slug);
    const publish = publishStore();
    await publish.setState(slug, { status: "live", publishedAt: "2026-10-01T12:00:00.000Z" });
    expect(await unpublishTenant(slug, "canceled", "billing", { store: publish })).toBe("unpublished");
    const offline = await publish.state(slug);
    expect(offline.status).toBe("offboarding");

    const live = (await readServedSite(slug, roots))!;
    await operatorEdits(slug);
    expect(await regenerateSite(slug, regenerateDeps())).toMatchObject({ kind: "drafted" });
    const newVersion = factsDigest(edited());
    expect(await confirmFacts(slug, { factsVersion: newVersion, attested: true, accountId: ACCOUNT }, gateDeps())).toEqual({
      ok: true,
      published: "promoted",
    });

    // The served version moved to the confirmed draft; the tenant was not republished.
    const swapped = (await readServedSite(slug, roots))!;
    expect(swapped.ref).not.toBe(live.ref);
    expect(swapped.inputs?.factsSha256).toBe(newVersion);
    expect(await publish.state(slug)).toEqual(offline);
    expect((await publish.latestEvent(slug, "publish"))).toBeNull();
  });
});

describe("a draft that fails: the live site stays and the owner is not asked", () => {
  it("a draft the gate refuses is a discard; no draft, no confirm prompt, live unchanged", async () => {
    const slug = "draft-fails-roofing";
    await paidAndLive(slug);
    const live = (await readServedSite(slug, roots))!;
    await operatorEdits(slug);
    const editedAt = new Date(Date.now() - 1000).toISOString();

    const failing = async (req: CandidateRequest): Promise<Candidate> => {
      const built = await buildCandidate(req);
      if (built.status !== "built") return built;
      const finding = { severity: "blocker" as const, rule: "test planted", where: "/", detail: "planted" };
      return {
        status: "qa_failed",
        costUsd: built.costUsd,
        ms: built.ms,
        startedAt: built.startedAt,
        finishedAt: built.finishedAt,
        failure: { error: "QA gate failed: 1 blocker.", at: built.finishedAt },
        plan: built.site.inputs.plan,
        qa: { passed: false, metrics: built.site.generation.qa.metrics, findings: [finding] },
      };
    };
    const outcome = await regenerateSite(slug, regenerateDeps({ build: failing }));
    expect(outcome).toMatchObject({ kind: "discarded", reason: "qa_failed" });
    expect((await readServedSite(slug, roots))!.ref).toBe(live.ref);
    expect(await readFactDraft(slug, roots)).toBeNull();
    expect(sent).toEqual([]);
    // The owner is not asked: there is no draft of these facts to confirm against.
    expect(await loadFactsGate(slug, gateDeps())).toEqual({ kind: "unavailable", reason: "site_out_of_date" });
    // Ops reads it as a failed draft.
    const status = factDraftStatus({
      factsVersion: factsDigest(edited()),
      served: live,
      draft: null,
      discard: await readRegenerateDiscard(slug, roots),
      lastEditAt: editedAt,
    });
    expect(status).toBe("failed");
  });

  it("with drafts off, the regenerate refuses unconfirmed paid facts as before (KK6-F5)", async () => {
    const slug = "drafts-off-roofing";
    await paidAndLive(slug);
    await operatorEdits(slug);
    expect(await regenerateSite(slug, regenerateDeps({ draftsEnabled: false }))).toEqual({ kind: "refused", reason: "facts_unconfirmed" });
    expect(await readFactDraft(slug, roots)).toBeNull();
  });

  it("an unpaid tenant never drafts: KK6-F5 does not apply, so the regenerate swaps as before", async () => {
    state = "claimed";
    const slug = "claimed-roofing";
    await paidAndLive(slug);
    const live = (await readServedSite(slug, roots))!;
    await operatorEdits(slug);
    const outcome = await regenerateSite(slug, regenerateDeps());
    expect(outcome.kind).toBe("promoted");
    expect((await readServedSite(slug, roots))!.ref).not.toBe(live.ref);
    expect(await readFactDraft(slug, roots)).toBeNull();
  });
});

describe("factDraftStatus", () => {
  const served = { ref: "r1", inputs: { factsSha256: "old" } as never };
  it("reads not_needed, needed, ready and failed", () => {
    expect(factDraftStatus({ factsVersion: "old", served, draft: null, discard: null, lastEditAt: null })).toBe("not_needed");
    expect(factDraftStatus({ factsVersion: "new", served, draft: null, discard: null, lastEditAt: "2026-10-29T10:00:00.000Z" })).toBe("needed");
    const draft = { basedOn: "r1", inputs: { factsSha256: "new" } as never };
    expect(factDraftStatus({ factsVersion: "new", served, draft, discard: null, lastEditAt: null })).toBe("ready");
    const discard = { at: "2026-10-29T11:00:00.000Z" };
    expect(factDraftStatus({ factsVersion: "new", served, draft: null, discard, lastEditAt: "2026-10-29T10:00:00.000Z" })).toBe("failed");
    // A discard from before the edit is about other facts.
    expect(factDraftStatus({ factsVersion: "new", served, draft: null, discard, lastEditAt: "2026-10-29T12:00:00.000Z" })).toBe("needed");
  });
});
