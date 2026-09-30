import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * ADR-0023 decision 7, the owner photo carry-forward. A regenerate of a site
 * that shows owner photos carries every approved one into the candidate by
 * the photo promote's own model-free re-dress (steps 2 and 3, over the LIVE
 * rows), gates the exact bytes with them placed, and keeps ruling B1: a swap
 * never drops a photo the owner did not ask to take down. A photo he did ask
 * to take down (withdrawn after the last promote) comes off, logged on its
 * grant and told, as the promote does it.
 *
 * Files backend, pinned before any store loads, as promote.test.ts. Every
 * image is synthetic, made by the encoder in `../photos/testing.ts` (U6, the
 * INV-14 proof rule: never a real owner's photo).
 */
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const { requestSite } = await import("./generate");
const store = await import("./store");
const { buildCandidate } = await import("./candidate");
const { regenerateSite } = await import("./regenerate");
const { mediaIdsIn, ownerLedgerMissing, promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
const { PAIR_PARTNER_LINES, PHOTOS_TAKEDOWN_LINE } = await import("@/app/_lib/photos/copy");
const { approvePhotos } = await import("@/app/_lib/photos/review");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoEmailMessage = import("@/app/_lib/photos/email").PhotoEmailMessage;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type RegenerateDeps = import("./regenerate").RegenerateDeps;
type Candidate = import("./candidate").Candidate;
type CandidateRequest = import("./candidate").CandidateRequest;
type PromoteInput = import("./store").PromoteInput;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
const REPLY_TO = "photos@northlight.test";
const OWNER = "owner@alpha-roofing.test";
const CALL_COST = 0.05;

let dir: string;
let roots: import("./store").StoreRoots;
let world: PhotoWorld;
let modelCalls: number;
let photoMail: PhotoEmailMessage[];
let rebuiltMail: EmailMessage[];
let promotes: PromoteInput[];

function providersWith(models: ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

/** The vandenberg replay behind a counter that charges per call, so spend is observable. */
function countingProvider(): ModelProvider {
  const inner = fakeModelProvider(VANDENBERG);
  return {
    async structured(args) {
      modelCalls += 1;
      return { ...(await inner.structured(args)), costUsd: CALL_COST };
    },
  };
}

const baseFacts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));

/** Different Sunday hours: the contact page changes, so a candidate differs from what is served and swaps in. */
async function changeFacts(): Promise<void> {
  const facts = baseFacts();
  await store.saveProspect({ slug: SLUG, facts: { ...facts, hours: { ...facts.hours, sun: "by appointment" } }, proof: proof() }, roots);
}

function photoDeps(): PromoteDeps {
  return {
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    sites: {
      readServed: (slug) => store.readServedSite(slug, roots),
      promote: (slug, args) => store.promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => store.loadProspect(slug, roots),
    recipient: async () => OWNER,
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email: {
      async send(message) {
        photoMail.push(message);
      },
    },
    replyTo: REPLY_TO,
    now: () => world.now,
  };
}

function regenDeps(over: Partial<RegenerateDeps> = {}): RegenerateDeps {
  return {
    prospect: (s) => store.loadProspect(s, roots),
    readServed: (s) => store.readServedSite(s, roots),
    promote: async (s, args) => {
      promotes.push(args);
      return store.promoteServedSite(s, args, roots);
    },
    recordDiscard: (s, d) => store.recordRegenerateDiscard(s, d, roots),
    firstGeneration: async () => {
      throw new Error("a site is served; no first generation");
    },
    claimed: async () => true,
    recipient: async () => OWNER,
    siteLink: async (s) => `https://${s}.customerready.app/?k=v1.test`,
    email: {
      async send(message) {
        rebuiltMail.push(message);
      },
    },
    replyTo: REPLY_TO,
    noticeApproved: true,
    // The vandenberg replay is labeled what it is: its copy is contract 1 (ADR-0026).
    channel: () => "fixture-replay",
    stockPort: null,
    ownerPhotos: photoDeps,
    now: () => world.now,
    ...over,
  };
}

/** Owner photos sent, approved and promoted onto the served site: the state a real owner's photos would be in. */
async function servePhotos(slots: string[]): Promise<{ ids: Record<string, string>; grantId: string }> {
  const sent = await sendOwnerPhotos(world, SLUG, slots);
  const ids = Object.values(sent.ids);
  const report = await approvePhotos(SLUG, ids, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(report.moved.length).toBe(ids.length);
  const outcome = await promoteOwnerPhotos(SLUG, photoDeps());
  expect(outcome).toMatchObject({ kind: "promoted", added: [...ids].sort() });
  photoMail = [];
  return sent;
}

/** A build that drops every gallery from the candidate's plan: the new plan has no frame for a before and after pair. */
const noGallery = async (req: CandidateRequest): Promise<Candidate> => {
  const built = await buildCandidate(req);
  if (built.status !== "built") return built;
  const pages = built.site.inputs.pages.map((p) => ({ ...p, sections: p.sections.map((sec) => ({ ...sec, gallery: [] })) }));
  return { ...built, site: { ...built.site, inputs: { ...built.site.inputs, pages } } };
};

/** A build that drops the team and bios bands: the crew photo's only place besides the hero panel. */
const noTeamBand = async (req: CandidateRequest): Promise<Candidate> => {
  const built = await buildCandidate(req);
  if (built.status !== "built") return built;
  const pages = built.site.inputs.pages.map((p) => ({ ...p, sections: p.sections.filter((sec) => sec.kind !== "team" && sec.kind !== "bios") }));
  return { ...built, site: { ...built.site, inputs: { ...built.site.inputs, pages } } };
};

const allHtml = (pages: Readonly<Record<string, string>>) => Object.values(pages).join("\n");

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-regen-owner-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  photoMail = [];
  rebuiltMail = [];
  promotes = [];
  await store.saveProspect({ slug: SLUG, facts: baseFacts(), proof: proof() }, roots);
  providersWith(fakeModelProvider(VANDENBERG));
  const first = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (first.status !== "ready") throw new Error(`generation did not finish: ${first.status}`);
  modelCalls = 0;
  providersWith(countingProvider());
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the carry-forward keeps every served owner photo (ADR-0023 decision 7)", () => {
  it("a regenerate swaps in a new version that draws every served owner photo, byte for byte, with no ledger row and no photo email", async () => {
    const { ids } = await servePhotos(["crew", "job1_before", "job1_after"]);
    const before = await store.readServedSite(SLUG, roots);
    const servedIds = Object.values(ids).sort();
    expect([...mediaIdsIn(before!.pages)].sort()).toEqual(servedIds);
    const actionsBefore = (await world.review.siteActions.listBySlug(SLUG)).length;
    await changeFacts();

    const outcome = await regenerateSite(SLUG, regenDeps());

    expect(outcome).toMatchObject({ kind: "promoted", claimed: true, notice: { status: "sent" }, ownerPhotosKept: servedIds });
    expect(outcome).not.toHaveProperty("ownerTakedown");
    expect(modelCalls).toBeGreaterThan(0);
    const after = await store.readServedSite(SLUG, roots);
    expect(after?.ref).not.toBe(before?.ref);
    expect(after?.pages).not.toEqual(before?.pages);
    // Byte-level: every served photo is drawn by the swapped pages, and every
    // variant URL the old pages loaded for it is loaded by the new pages.
    const html = allHtml(after!.pages);
    for (const id of servedIds) {
      expect(html).toContain(`/_media/${id}/`);
      const urls = new Set([...allHtml(before!.pages).matchAll(new RegExp(`/_media/${id}/[0-9]+\\.(?:avif|webp)`, "g"))].map((m) => m[0]));
      expect(urls.size).toBeGreaterThan(0);
      for (const url of urls) expect(html).toContain(url);
    }
    expect([...mediaIdsIn(after!.pages)].sort()).toEqual(servedIds);
    // The stored map is the served map, and the version names no photo change.
    expect(after?.inputs?.ownerPhotos).toEqual(before?.inputs?.ownerPhotos);
    expect(after?.inputs?.ownerChange).toBeUndefined();
    // The gate that passed is the one with the owner photos placed.
    expect(after?.generation.qa.passed).toBe(true);
    // Nothing on the consent ledger and no photo email: nothing about the photos changed.
    expect((await world.review.siteActions.listBySlug(SLUG)).length).toBe(actionsBefore);
    expect(photoMail).toEqual([]);
    expect(rebuiltMail.map((m) => m.template)).toEqual(["site_rebuilt"]);
  });

  it("a photo approved but never served is not added by a regenerate; it waits for the photo promote", async () => {
    const { ids } = await servePhotos(["crew"]);
    const extra = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approvePhotos(SLUG, Object.values(extra.ids), OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toMatchObject({ kind: "promoted", ownerPhotosKept: [ids.crew] });
    const after = await store.readServedSite(SLUG, roots);
    expect([...mediaIdsIn(after!.pages)]).toEqual([ids.crew]);
  });
});

describe("ruling B1: a regenerate never drops a photo the owner did not ask to take down", () => {
  it("owner_photo_unplaceable: the new plan has no frame for the served pair, so the candidate is discarded with its spend and the served site keeps the photos", async () => {
    await servePhotos(["crew", "job1_before", "job1_after"]);
    const before = await store.readServedSite(SLUG, roots);
    const actionsBefore = (await world.review.siteActions.listBySlug(SLUG)).length;
    await changeFacts();

    const outcome = await regenerateSite(SLUG, regenDeps({ build: noGallery }));

    expect(outcome).toMatchObject({ kind: "discarded", reason: "owner_photo_unplaceable", blockers: 2 });
    expect(modelCalls).toBeGreaterThan(0);
    expect(promotes).toHaveLength(0);
    const after = await store.readServedSite(SLUG, roots);
    expect(after?.ref).toBe(before?.ref);
    expect(after?.pages).toEqual(before?.pages);
    // Spend accounting: recorded under its own reason (CF3), never as qa_failed.
    const discard = await store.readRegenerateDiscard(SLUG, roots);
    expect(discard?.reason).toBe("owner_photo_unplaceable");
    expect(discard?.detail).toMatch(/^2 served owner photos \(job_after, job_before\) would leave the site unasked/);
    expect(discard?.costUsd).toBeCloseTo(modelCalls * CALL_COST, 4);
    expect(await store.readFailure(SLUG, roots)).toBeNull();
    expect((await world.review.siteActions.listBySlug(SLUG)).length).toBe(actionsBefore);
    expect(photoMail).toEqual([]);
    expect(rebuiltMail).toEqual([]);
  });

  it("a served photo whose variant cannot be read refuses variants_unreadable before any model call", async () => {
    const { ids } = await servePhotos(["crew"]);
    const before = await store.readServedSite(SLUG, roots);
    const unreadable: PromoteDeps["bytes"] = {
      async read(args) {
        if (args.path.includes(ids.crew as string)) return null;
        return world.bytes.read(args);
      },
    };
    const outcome = await regenerateSite(SLUG, regenDeps({ ownerPhotos: () => ({ ...photoDeps(), bytes: unreadable }) }));
    expect(outcome).toEqual({ kind: "refused", reason: "variants_unreadable" });
    expect(modelCalls).toBe(0);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(before?.ref);
    expect(await store.readRegenerateDiscard(SLUG, roots)).toBeNull();
  });

  it("owner_ledger_pending: the promote that put the photos up has no action_log row yet, so nothing is spent", async () => {
    await servePhotos(["crew"]);
    // The promote's swap landed and its ledger write did not.
    world.state.actions = [];
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toEqual({ kind: "refused", reason: "owner_ledger_pending" });
    expect(modelCalls).toBe(0);
  });

  it("owner_ledger_pending is per photo: one grant's row written and the other's lost still refuses before any model call", async () => {
    const first = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    const all = [...Object.values(first.ids), ...Object.values(second.ids)];
    await approvePhotos(SLUG, all, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    expect(await promoteOwnerPhotos(SLUG, photoDeps())).toMatchObject({ kind: "promoted", added: [...all].sort() });
    world.state.actions = (world.state.actions ?? []).filter((a) => a.consentGrantId === first.grantId);
    expect(world.state.actions).toHaveLength(1);
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toEqual({ kind: "refused", reason: "owner_ledger_pending" });
    expect(modelCalls).toBe(0);
  });

  it("owner_photo_below_floor: a served pair the pair floor now refuses is named before any model call, never dropped silently", async () => {
    const { ids } = await servePhotos(["crew", "job1_before", "job1_after"]);
    const before = await store.readServedSite(SLUG, roots);
    // Synthetic: the live rows now read under the 1000 px pair floor (docs/05 section 7).
    world.state.media = world.state.media.map((m) => (m.id === ids.job1_before ? { ...m, width: 900, height: 560 } : m));
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toEqual({ kind: "refused", reason: "owner_photo_below_floor" });
    expect(modelCalls).toBe(0);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(before?.ref);
  });

  it("owner_photo_below_floor after the build: a crew photo the hero floor now refuses, in a plan with no team band to draw it instead, discards with the floor named", async () => {
    const { ids } = await servePhotos(["crew"]);
    const before = await store.readServedSite(SLUG, roots);
    // Synthetic: the crew photo's live row now reads as a portrait, outside the hero floor's aspect.
    world.state.media = world.state.media.map((m) => (m.id === ids.crew ? { ...m, width: 1000, height: 1600 } : m));
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps({ build: noTeamBand }));
    expect(outcome).toMatchObject({ kind: "discarded", reason: "owner_photo_below_floor", blockers: 1 });
    expect(promotes).toHaveLength(0);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(before?.ref);
    const discard = await store.readRegenerateDiscard(SLUG, roots);
    expect(discard?.reason).toBe("owner_photo_below_floor");
    expect(discard?.detail).toMatch(/^1 served owner photo \(crew\) would leave the site unasked: .*; under the size floor: .* aspect 0\.63/);
    expect(discard?.costUsd).toBeCloseTo(modelCalls * CALL_COST, 4);
  });

  it("the same under-floor crew photo in a plan with a team band is carried there, not dropped", async () => {
    const { ids } = await servePhotos(["crew"]);
    world.state.media = world.state.media.map((m) => (m.id === ids.crew ? { ...m, width: 1000, height: 1600 } : m));
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toMatchObject({ kind: "promoted", ownerPhotosKept: [ids.crew] });
    expect(mediaIdsIn((await store.readServedSite(SLUG, roots))!.pages).has(ids.crew as string)).toBe(true);
  });
});

describe("a photo withdrawn after the last promote comes off, as a requested removal (queen's review, sprint gg)", () => {
  it("the carried map is built from live rows: the withdrawn photo is in no swapped page, it is logged on its grant and told, and the rest are kept", async () => {
    const { ids, grantId } = await servePhotos(["crew", "job1_before", "job1_after"]);
    const before = await store.readServedSite(SLUG, roots);
    const crew = ids.crew as string;
    // Withdrawn after the last promote, and the promote the withdraw runs never
    // finished: the stored map still carries the photo.
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: crew });
    await world.tables.ownerMedia.markWithdrawn(SLUG, crew, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    expect(Object.values(before!.inputs!.ownerPhotos).map((p) => p!.mediaId)).toContain(crew);
    const actionsBefore = (await world.review.siteActions.listBySlug(SLUG)).length;
    await changeFacts();

    const outcome = await regenerateSite(SLUG, regenDeps());

    const kept = [ids.job1_after, ids.job1_before].sort() as string[];
    expect(outcome).toMatchObject({
      kind: "promoted",
      ownerPhotosKept: kept,
      ownerTakedown: { removed: [crew], ledger: "written", notify: { notified: true } },
    });
    const after = await store.readServedSite(SLUG, roots);
    // Not in the swapped pages, not in the stored map; the pair stays.
    expect(allHtml(after!.pages)).not.toContain(`/_media/${crew}/`);
    expect(Object.values(after!.inputs!.ownerPhotos).map((p) => p!.mediaId)).not.toContain(crew);
    expect([...mediaIdsIn(after!.pages)].sort()).toEqual(kept);
    expect(after?.inputs?.ownerChange).toEqual({ added: [], removed: [crew] });
    // B1 treated it as requested: one site_photos row on its grant, naming the new version, notified.
    const actions = await world.review.siteActions.listBySlug(SLUG);
    expect(actions.length).toBe(actionsBefore + 1);
    const row = actions.find((r) => (r.payload as { siteRef?: string }).siteRef === after!.ref)!;
    expect(row.consentGrantId).toBe(grantId);
    expect(row.payload).toEqual({ siteRef: after!.ref, added: [], removed: [crew] });
    expect(row.notifiedAt).not.toBeNull();
    // The removal email, on the watched reply-to, then the rebuild notice.
    expect(photoMail).toHaveLength(1);
    expect(photoMail[0]).toMatchObject({ to: OWNER, replyTo: REPLY_TO });
    expect(rebuiltMail.map((m) => m.template)).toEqual(["site_rebuilt"]);
  });

  it("(h) the half-pair ruling: an unfinished half-pair withdraw; the partner is not carried, the row lands on its grant naming it in pairPartners, and the removal email carries the pair line", async () => {
    const { ids, grantId } = await servePhotos(["crew", "job1_before", "job1_after"]);
    const before = ids.job1_before as string;
    const after = ids.job1_after as string;
    const afterRow = { ...world.state.media.find((m) => m.id === after)! };
    // The before withdrawn; the promote the withdraw runs never finished.
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: before });
    await world.tables.ownerMedia.markWithdrawn(SLUG, before, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    const actionsBefore = (await world.review.siteActions.listBySlug(SLUG)).length;
    await changeFacts();

    const outcome = await regenerateSite(SLUG, regenDeps());

    expect(outcome).toMatchObject({
      kind: "promoted",
      ownerPhotosKept: [ids.crew],
      ownerTakedown: { removed: [before, after].sort(), ledger: "written", notify: { notified: true } },
    });
    const served = await store.readServedSite(SLUG, roots);
    expect([...mediaIdsIn(served!.pages)]).toEqual([ids.crew]);
    expect(served!.inputs!.ownerChange).toEqual({ added: [], removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] });
    const actions = await world.review.siteActions.listBySlug(SLUG);
    expect(actions.length).toBe(actionsBefore + 1);
    const row = actions.find((r) => (r.payload as { siteRef?: string }).siteRef === served!.ref)!;
    expect(row.consentGrantId).toBe(grantId);
    expect(row.payload).toEqual({ siteRef: served!.ref, added: [], removed: [before, after].sort(), pairPartners: [{ removed: after, because: before }] });
    expect(ownerLedgerMissing(served!.ref, served!.inputs!.ownerChange, actions)).toEqual({ added: [], removed: [] });
    // The partner is untouched.
    expect(world.state.media.find((m) => m.id === after)).toMatchObject({ reviewStatus: "approved", reviewedAt: afterRow.reviewedAt });
    expect(world.bytes.get(afterRow.storagePath)).not.toBeNull();
    // The removal email: 2 off, the before pair line, the takedown line.
    expect(photoMail).toHaveLength(1);
    const text = (photoMail[0]!.data as { text: string; subject: string }).text.split("\n\n");
    expect(photoMail[0]!.data).toMatchObject({ removed: 2, subject: "2 photos are off your site" });
    expect(text).toEqual(expect.arrayContaining([PAIR_PARTNER_LINES.before, PHOTOS_TAKEDOWN_LINE]));
    expect(rebuiltMail.map((m) => m.template)).toEqual(["site_rebuilt"]);
  });

  it("(h) the partner of an asked half is not carried and its variant is not read: unreadable, the takedown still finishes", async () => {
    const { ids } = await servePhotos(["job1_before", "job1_after"]);
    const tenantId = world.tenants.get(SLUG)!.tenantId;
    await world.bytes.remove({ tenantId, mediaId: ids.job1_before as string });
    await world.tables.ownerMedia.markWithdrawn(SLUG, ids.job1_before as string, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    await world.bytes.remove({ tenantId, mediaId: ids.job1_after as string });
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toMatchObject({ kind: "promoted", ownerTakedown: { removed: [ids.job1_before, ids.job1_after].sort(), ledger: "written" } });
    expect(world.state.media.find((m) => m.id === ids.job1_after)!.reviewStatus).toBe("approved");
  });

  it("the half-pair exemption does not reach a partner whose half left for another reason: the before under its floor still refuses before any model call", async () => {
    const { ids } = await servePhotos(["job1_before", "job1_after"]);
    world.state.media = world.state.media.map((m) => (m.id === ids.job1_before ? { ...m, width: 900, height: 560 } : m));
    await changeFacts();
    const outcome = await regenerateSite(SLUG, regenDeps());
    expect(outcome).toEqual({ kind: "refused", reason: "owner_photo_below_floor" });
    expect(modelCalls).toBe(0);
  });

  it("a requested takedown needs its removal email sendable: no photo sender refuses before any model call", async () => {
    const { ids } = await servePhotos(["crew"]);
    await world.tables.ownerMedia.markWithdrawn(SLUG, ids.crew as string, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    const outcome = await regenerateSite(SLUG, regenDeps({ ownerPhotos: () => ({ ...photoDeps(), email: null }) }));
    expect(outcome).toEqual({ kind: "refused", reason: "no_email_sender" });
    expect(modelCalls).toBe(0);
  });
});
