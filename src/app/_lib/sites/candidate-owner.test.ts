import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import type { OwnerPhotoSource } from "@/lib/pipeline/run";

/**
 * A first generation places approved owner photos (ADR-0019 decision 6:
 * "with no served version yet, approval only records, and the next
 * generation's DRESS stage reads approved rows"), and the photo going up is
 * finished by the promote's own ledger and email (INV-1's amendment, INV-2,
 * INV-14 B5), never by a second writer.
 *
 * The map is built the way the promote builds it: approved rows, grant
 * unrevoked, 640 WebP variant readable, then `buildOwnerMap`. Never a stored
 * map. The generated version records the placed ids as its `ownerChange`, so
 * the promote run right after the write finds its ledger unfinished, writes
 * the row at the version's own finish time (step 1), and sends the one
 * photos-up email (step 7).
 *
 * Files backend, pinned before any store loads. Every image is synthetic,
 * made by the encoder in `../photos/testing.ts` (INV-14 U6).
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

/** One test plants an owner photo as a share image in the STORED render only, to prove the stored bytes are gated. */
const plant = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("./render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./render")>();
  return {
    ...actual,
    renderFromInputs: (...args: Parameters<typeof actual.renderFromInputs>) => {
      const pages = actual.renderFromInputs(...args);
      const id = plant.id;
      if (!id) return pages;
      return Object.fromEntries(
        Object.entries(pages).map(([path, html]) => [path, html.replace("</head>", `<meta property="og:image" content="/_media/${id}/1280.webp"></head>`)]),
      );
    },
  };
});

const store = await import("./store");
const { buildCandidate } = await import("./candidate");
const { buildOwnerMap, ownerLedgerUnfinished, ownerVariantReadable, promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
const { approvePhotos } = await import("@/app/_lib/photos/review");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoEmailMessage = import("@/app/_lib/photos/email").PhotoEmailMessage;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type OwnerMediaRow = import("@/app/_lib/photos/tables").OwnerMediaRow;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
const SLOW = 60_000;
const GENERATED_AT = new Date("2026-09-28T09:00:00.000Z");
const PROMOTE_AT = new Date("2026-09-28T09:00:05.000Z");

let dir: string;
let roots: import("./store").StoreRoots;
let world: PhotoWorld;
let modelCalls = 0;

function harness(over: { email?: boolean } = {}): { deps: PromoteDeps; sent: PhotoEmailMessage[] } {
  const sent: PhotoEmailMessage[] = [];
  const deps: PromoteDeps = {
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    sites: {
      readServed: (slug) => store.readServedSite(slug, roots),
      promote: (slug, args) => store.promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => store.loadProspect(slug, roots),
    recipient: async () => "owner@alpha-roofing.test",
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email:
      over.email === false
        ? null
        : {
            async send(message) {
              sent.push(message);
            },
          },
    replyTo: "photos@northlight.test",
    now: () => world.now,
  };
  return { deps, sent };
}

/** The promote's step 2, over LIVE rows: approved, grant unrevoked, variant readable. The map is `buildOwnerMap`'s. */
async function liveSource(): Promise<OwnerPhotoSource> {
  const usable: OwnerMediaRow[] = [];
  for (const row of await world.review.ownerReview.listByStatus(SLUG, "approved")) {
    const grant = await world.tables.sitePhotoGrants.getById(SLUG, row.consentGrantId);
    if (!grant || grant.revokedAt !== null) continue;
    if (!(await ownerVariantReadable(row, world.bytes))) continue;
    usable.push(row);
  }
  const slotOf = new Map(usable.map((r) => [r.id, r.slot]));
  return { mapFor: (pack) => buildOwnerMap(pack, usable), slotIdOf: (id) => slotOf.get(id) };
}

async function approve(ids: string[]): Promise<void> {
  const report = await approvePhotos(SLUG, ids, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(report.moved.length + report.already.length).toBe(ids.length);
}

async function candidate(ownerPhotos?: OwnerPhotoSource, pin?: import("@/lib/design/variation").PresentationRecord) {
  const record = await store.loadProspect(SLUG, roots);
  if (!record) throw new Error("no prospect");
  return buildCandidate({
    slug: SLUG,
    record,
    stockPort: null,
    channel: "fixture-replay",
    startedAt: GENERATED_AT,
    now: () => GENERATED_AT,
    ...(ownerPhotos ? { ownerPhotos } : {}),
    ...(pin ? { pin } : {}),
  });
}

const drawnIds = (pages: Record<string, string>) => new Set([...Object.values(pages).join("\n").matchAll(/\/_media\/([0-9a-z-]+)\//g)].map((m) => m[1]));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-candidate-owner-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  modelCalls = 0;
  const inner = fakeModelProvider(VANDENBERG);
  const counting: ModelProvider = {
    structured(args) {
      modelCalls += 1;
      return inner.structured(args);
    },
  };
  setProviders({ models: counting, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  plant.id = null;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a first generation places approved owner photos, and the promote finishes the photo going up", () => {
  it(
    "places the live approved map, records it as the version's owner change, and the promote writes one row at the version's finish and one email",
    async () => {
      const sent1 = await sendOwnerPhotos(world, SLUG, ["crew", "job1_before", "job1_after"]);
      const ids = Object.values(sent1.ids).sort();
      await approve(ids);

      const built = await candidate(await liveSource());
      if (built.status !== "built") throw new Error(JSON.stringify(built));
      const { inputs, pages } = built.site;
      expect(inputs.ownerChange).toEqual({ added: ids, removed: [] });
      expect(Object.values(inputs.ownerPhotos).map((p) => p!.mediaId).sort()).toEqual(ids);
      const drawn = drawnIds(pages);
      for (const id of ids) expect(drawn.has(id)).toBe(true);
      expect(built.site.generation.qa.passed).toBe(true);

      // The platform's write (generate-on-request), then the promote.
      await store.writeStoredSite(SLUG, built.site, roots);
      const served = await store.readServedSite(SLUG, roots);
      if (!served?.inputs) throw new Error("not served");
      expect(ownerLedgerUnfinished(served.ref, served.inputs.ownerChange, [])).toBe(true);

      world.now = PROMOTE_AT;
      const { deps, sent } = harness();
      const outcome = await promoteOwnerPhotos(SLUG, deps);
      expect(outcome).toMatchObject({ kind: "unchanged", placed: ids });
      expect((await store.readServedSite(SLUG, roots))?.ref).toBe(served.ref);

      const rows = await world.review.siteActions.listBySlug(SLUG);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        consentGrantId: sent1.grantId,
        target: `site:${served.ref}`,
        payload: { siteRef: served.ref, added: ids, removed: [] },
        performedAt: GENERATED_AT.toISOString(),
        notifiedAt: PROMOTE_AT.toISOString(),
      });
      expect(sent).toHaveLength(1);
      expect(sent[0]!.data).toMatchObject({ added: 3, removed: 0 });
      expect(ownerLedgerUnfinished(served.ref, served.inputs.ownerChange, rows)).toBe(false);
    },
    SLOW,
  );

  it(
    "with no sender the promote still writes the row (CF4) and refuses; the row stays unnotified for the B3 alert",
    async () => {
      const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
      await approve(Object.values(ids));
      const built = await candidate(await liveSource());
      if (built.status !== "built") throw new Error(JSON.stringify(built));
      await store.writeStoredSite(SLUG, built.site, roots);

      const { deps } = harness({ email: false });
      expect(await promoteOwnerPhotos(SLUG, deps)).toMatchObject({ kind: "refused", reason: "no_email_sender" });
      const rows = await world.review.siteActions.listBySlug(SLUG);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.notifiedAt).toBeNull();
    },
    SLOW,
  );

  it(
    "live rows only: a pending photo and a photo whose grant was revoked are not placed",
    async () => {
      const first = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
      await approve(Object.values(first.ids));
      world.state.grants = world.state.grants.map((g) => (g.id === first.grantId ? { ...g, revokedAt: world.now.toISOString() } : g));
      const second = await sendOwnerPhotos(world, SLUG, ["crew"]);
      // Sent, never approved.
      const built = await candidate(await liveSource());
      if (built.status !== "built") throw new Error(JSON.stringify(built));
      expect(built.site.inputs.ownerPhotos).toEqual({});
      expect("ownerChange" in built.site.inputs).toBe(false);
      const drawn = drawnIds(built.site.pages);
      for (const id of [...Object.values(first.ids), second.ids.crew!]) expect(drawn.has(id)).toBe(false);
    },
    SLOW,
  );

  it(
    "without a source: the stored map is empty and there is no owner change, exactly as before",
    async () => {
      const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
      await approve(Object.values(ids));
      const built = await candidate();
      if (built.status !== "built") throw new Error(JSON.stringify(built));
      expect(built.site.inputs.ownerPhotos).toEqual({});
      expect("ownerChange" in built.site.inputs).toBe(false);
      expect(drawnIds(built.site.pages).size).toBe(0);
    },
    SLOW,
  );

  it("refuses owner photos on a pinned run before any model call", async () => {
    await expect(candidate({ mapFor: () => ({}) }, { theme: "ironwood", accent: "a", motif: "m", rhythm: "r" })).rejects.toThrow(/first generation only/);
    expect(modelCalls).toBe(0);
  });

  it(
    "the stored bytes are gated with the same map: an owner photo planted as a share image in the stored render fails the candidate",
    async () => {
      const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
      await approve(Object.values(ids));
      plant.id = ids.crew!;
      const built = await candidate(await liveSource());
      expect(built.status).toBe("qa_failed");
      if (built.status !== "qa_failed") return;
      expect(built.qa.findings.filter((f) => f.severity === "blocker").map((f) => f.rule)).toContain("INV-14 owner-photo-share-image");
    },
    SLOW,
  );
});
