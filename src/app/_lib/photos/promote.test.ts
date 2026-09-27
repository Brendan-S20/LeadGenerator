import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { ownerMasterPath } from "@/lib/providers/storage/paths";

// The files backend, pinned before any store loads: this suite reads and
// writes the site directory the promote swaps. The postgres promote is a
// declared join point (`sites/promote-tables.ts`) with its own not-wired case
// below.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

// Item 6, sprint ff wave 3: the promote's gate IS `gateServedBytes`. A
// pass-through recorder around the real function, so every call's input and
// result can be compared with what the promote stored or refused.
const sharedGate = vi.hoisted(() => ({ calls: [] as { input: import("@/app/_lib/sites/served-gate").ServedGateInput; result: import("@/app/_lib/sites/served-gate").ServedGateResult }[] }));
vi.mock("@/app/_lib/sites/served-gate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/sites/served-gate")>();
  return {
    ...real,
    gateServedBytes: (input: import("@/app/_lib/sites/served-gate").ServedGateInput) => {
      const result = real.gateServedBytes(input);
      sharedGate.calls.push({ input, result });
      return result;
    },
  };
});

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { renderFromInputs } = await import("@/app/_lib/sites/render");
const { photosUpEmail } = await import("./copy");
const { promoteOwnerPhotos, buildOwnerMap, mediaIdsIn } = await import("./promote");
const { approvePhotos } = await import("./review");
const { photoWorld, sendOwnerPhotos } = await import("./testing");
type PromoteDeps = import("./promote").PromoteDeps;
type PhotoEmailMessage = import("./email").PhotoEmailMessage;
type PhotoWorld = import("./testing").PhotoWorld;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
const REPLY_TO = "photos@northlight.test";
const OWNER = "owner@alpha-roofing.test";

let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let world: PhotoWorld;
let modelCalls: number;

function providersWith(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

async function seedAndGenerate(): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  await store.saveProspect({ slug: SLUG, facts, proof }, roots);
  providersWith(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
  // From here on, any model call fails the test that made it.
  modelCalls = 0;
  providersWith({
    async structured() {
      modelCalls += 1;
      throw new Error("a model was called during a promote");
    },
  });
}

interface Harness {
  deps: PromoteDeps;
  sent: PhotoEmailMessage[];
}

function harness(over: Partial<PromoteDeps> = {}): Harness {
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
    recipient: async () => OWNER,
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email: {
      async send(message) {
        sent.push(message);
      },
    },
    replyTo: REPLY_TO,
    now: () => world.now,
    ...over,
  };
  return { deps, sent };
}

const siteDir = () => join(roots.sitesRoot, SLUG);
const digestOfSite = () =>
  createHash("sha256")
    .update(readFileSync(join(siteDir(), "pages.json")))
    .update(readFileSync(join(siteDir(), "generation.json")))
    .digest("hex");

async function approve(ids: string[]): Promise<void> {
  const report = await approvePhotos(SLUG, ids, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(report.moved.length + report.already.length).toBe(ids.length);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-promote-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  await seedAndGenerate();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a generation stores what it rendered from", () => {
  it("the stored inputs re-render the stored pages byte for byte, so a rebuild needs no model", async () => {
    const served = await store.readServedSite(SLUG, roots);
    expect(served?.inputs).not.toBeNull();
    const record = await store.loadProspect(SLUG, roots);
    const again = renderFromInputs(served!.inputs!, { facts: record!.facts, ...(record!.proof ? { proof: record!.proof } : {}) });
    expect(again).toEqual(served!.pages);
    expect(served!.inputs!.ownerPhotos).toEqual({});
  });
});

describe("the promote puts approved photos on the served site", () => {
  it("rebuilds with no model call, swaps in a new version whose home page carries the photo, and archives the old one", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew", "job1_before", "job1_after"]);
    await approve(Object.values(ids));
    const before = await store.readServedSite(SLUG, roots);
    const { deps } = harness();

    const outcome = await promoteOwnerPhotos(SLUG, deps);

    expect(outcome.kind).toBe("promoted");
    expect(modelCalls).toBe(0);
    const after = await store.readServedSite(SLUG, roots);
    expect(after!.ref).not.toBe(before!.ref);
    expect(after!.pages["/"]).toContain(`/_media/${ids.crew}/`);
    expect(after!.generation.channel).toBe("promote");
    expect(after!.generation.qa.passed).toBe(true);
    // The old version is kept whole, not overwritten.
    const archived = readdirSync(join(siteDir(), "superseded"));
    expect(archived).toHaveLength(1);
    expect(readFileSync(join(siteDir(), "superseded", archived[0]!, "pages.json"), "utf8")).toBe(JSON.stringify(before!.pages));
    // What was drawn is exactly what the stored map says.
    const drawn = mediaIdsIn(after!.pages);
    const recorded = Object.values(after!.inputs!.ownerPhotos).map((p) => p!.mediaId);
    expect([...drawn].sort()).toEqual([...recorded].sort());
  });

  it("writes one site_photos action_log row on the grant the photos were sent under, and stamps notified_at when the email is handed over", async () => {
    const { ids, grantId } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const { deps, sent } = harness();

    const outcome = await promoteOwnerPhotos(SLUG, deps);
    if (outcome.kind !== "promoted") throw new Error(outcome.kind);

    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      consentGrantId: grantId,
      class: "site_photos",
      action: "site_photos.promote",
      target: `site:${outcome.ref}`,
      payload: { siteRef: outcome.ref, added: [ids.crew], removed: [] },
      performedAt: world.now.toISOString(),
      notifiedAt: world.now.toISOString(),
    });
    expect(sent).toHaveLength(1);
    expect(outcome.notify).toEqual({ rows: 1, notified: true });
  });

  it("the photos-up email: transactional, the watched reply-to, the copy module's words, a link to the site and no photo", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const { deps, sent } = harness();
    await promoteOwnerPhotos(SLUG, deps);

    const [message] = sent;
    expect(message!.template).toBe("photos_up");
    expect(message!.to).toBe(OWNER);
    expect(message!.replyTo).toBe(REPLY_TO);
    const record = await store.loadProspect(SLUG, roots);
    const expected = photosUpEmail(record!.facts.displayName, "https://alpha-roofing.customerready.app/?k=v1.test", { added: 1, removed: 0 });
    expect(message!.data.subject).toBe(expected.subject);
    expect(message!.data.text).toBe(expected.paragraphs.join("\n\n"));
    // Nowhere else: the message is text and a link. No field names a media
    // id, a storage path, an image or an attachment.
    const raw = JSON.stringify(message);
    expect(Object.keys(message!).sort()).toEqual(["data", "replyTo", "template", "to"]);
    expect(Object.keys(message!.data).sort()).toEqual(["added", "businessName", "removed", "siteUrl", "subject", "text"]);
    expect(raw).not.toContain(ids.crew!);
    expect(raw).not.toMatch(/_media|owner-photos|<img|data:image|base64|attachment/i);
  });

  it("a send that fails leaves the row unnotified and the site promoted; a re-run sends it once and stamps it", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const failing = harness({
      email: {
        async send() {
          throw new Error("provider down");
        },
      },
    });
    const first = await promoteOwnerPhotos(SLUG, failing.deps);
    expect(first.kind).toBe("promoted");
    if (first.kind === "promoted") expect(first.notify).toMatchObject({ rows: 1, notified: false });
    expect((await world.review.siteActions.listBySlug(SLUG))[0]!.notifiedAt).toBeNull();

    world.now = new Date("2026-09-25T13:00:00.000Z");
    const retry = harness();
    const second = await promoteOwnerPhotos(SLUG, retry.deps);
    expect(second.kind).toBe("unchanged");
    expect(retry.sent).toHaveLength(1);
    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.notifiedAt).toBe("2026-09-25T13:00:00.000Z");

    const third = harness();
    expect((await promoteOwnerPhotos(SLUG, third.deps)).kind).toBe("unchanged");
    expect(third.sent).toHaveLength(0);
  });
});

describe("a QA-failed promote leaves the served site untouched", () => {
  it("records the failure beside the site, keeps the approval, writes no ledger row, sends nothing; fixing the cause and re-running promotes", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    // Plant a blocker in the stored inputs the rebuild reads (an em dash in
    // the written copy): the gate runs again on every promote and trusts no
    // earlier pass.
    const inputsFile = join(siteDir(), "inputs.json");
    const original = readFileSync(inputsFile, "utf8");
    const inputs = JSON.parse(original) as { pages: { sections: { heading?: string }[] }[] };
    inputs.pages[0]!.sections[0]!.heading = `Planted ${String.fromCharCode(0x2014)} blocker`;
    writeFileSync(inputsFile, JSON.stringify(inputs), "utf8");
    const pagesBefore = digestOfSite();
    const { deps, sent } = harness();

    const outcome = await promoteOwnerPhotos(SLUG, deps);

    expect(outcome.kind).toBe("qa_failed");
    expect(digestOfSite()).toBe(pagesBefore);
    expect(existsSync(join(siteDir(), "superseded"))).toBe(false);
    expect(existsSync(join(siteDir(), "failure.json"))).toBe(false);
    const failure = JSON.parse(readFileSync(join(siteDir(), "promote-failure.json"), "utf8")) as { mediaIds: string[]; findings: unknown[] };
    expect(failure.mediaIds).toEqual([ids.crew]);
    expect(failure.findings.length).toBeGreaterThan(0);
    expect((await world.tables.ownerMedia.getById(SLUG, ids.crew!))!.reviewStatus).toBe("approved");
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(sent).toEqual([]);
    expect(modelCalls).toBe(0);

    writeFileSync(inputsFile, original, "utf8");
    const retried = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(retried.kind).toBe("promoted");
    expect(existsSync(join(siteDir(), "promote-failure.json"))).toBe(false);
  });
});

describe("the preflight refuses before anything is rendered or written", () => {
  async function approvedCrew(): Promise<string> {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    return ids.crew!;
  }

  it.each([
    ["no_email_sender", { email: null }],
    ["no_reply_to", { replyTo: null }],
    ["no_recipient", { recipient: async () => null }],
    [
      "no_site_link",
      {
        siteLink: async () => {
          throw new Error("no secret");
        },
      },
    ],
  ] as const)("%s: no photo goes up without the email", async (reason, over) => {
    await approvedCrew();
    const before = digestOfSite();
    const outcome = await promoteOwnerPhotos(SLUG, harness(over as Partial<PromoteDeps>).deps);
    expect(outcome).toMatchObject({ kind: "refused", reason });
    expect(digestOfSite()).toBe(before);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
  });

  it("no_inputs: a site stored before inputs existed is not rebuilt", async () => {
    await approvedCrew();
    rmSync(join(siteDir(), "inputs.json"));
    expect(await promoteOwnerPhotos(SLUG, harness().deps)).toMatchObject({ kind: "refused", reason: "no_inputs" });
  });

  it("inputs_changed: facts edited since generation would change more than photos", async () => {
    await approvedCrew();
    const record = await store.loadProspect(SLUG, roots);
    await store.saveProspect({ ...record!, facts: { ...record!.facts, phone: "(616) 555-0199" } }, roots);
    const before = digestOfSite();
    expect(await promoteOwnerPhotos(SLUG, harness().deps)).toMatchObject({ kind: "refused", reason: "inputs_changed" });
    expect(digestOfSite()).toBe(before);
  });

  it("no_served_site: the approval stands and nothing else happens", async () => {
    await approvedCrew();
    rmSync(siteDir(), { recursive: true });
    expect(await promoteOwnerPhotos(SLUG, harness().deps)).toMatchObject({ kind: "refused", reason: "no_served_site" });
  });
});

describe("only approved photos under a live grant, placed by the pack's rules", () => {
  it("a pending photo is never placed", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const outcome = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(outcome).toMatchObject({ kind: "unchanged", placed: [] });
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).not.toContain(ids.crew!);
  });

  it("a photo whose grant was revoked is skipped", async () => {
    const { ids, grantId } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    world.state.grants = world.state.grants.map((g) => (g.id === grantId ? { ...g, revokedAt: world.now.toISOString() } : g));
    const outcome = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(outcome).toMatchObject({ kind: "unchanged", skipped: [{ mediaId: ids.crew, why: "grant_revoked" }] });
  });

  it("an approved photo whose variants are gone is skipped, not drawn as a broken image", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: ids.crew! });
    const outcome = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(outcome).toMatchObject({ kind: "unchanged", skipped: [{ mediaId: ids.crew, why: "variants_missing" }] });
  });

  it("a before without its after never enters the map; the pair enters together, from one job", () => {
    const row = (id: string, slot: string) => ({
      id,
      tenantId: "t",
      slug: SLUG,
      slot,
      storagePath: ownerMasterPath("a1111111-1111-4111-8111-111111111111", "b1111111-1111-4111-8111-111111111111")!,
      altText: `Alpha Roofing ${slot}`,
      license: "owner_upload" as const,
      reviewStatus: "approved" as const,
      reviewedAt: "2026-09-25T12:00:00.000Z",
      reviewedBy: OPERATOR,
      consentGrantId: "g",
      photoRequestId: "r",
      width: 1600,
      height: 1000,
      bytes: 1,
      contentSha256: "0".repeat(64),
      clientUploadId: null,
      createdAt: "2026-09-25T12:00:00.000Z",
    });
    expect(buildOwnerMap("trades_replacement", [row("b1", "job1_before"), row("a2", "job2_after")])).toEqual({});
    const map = buildOwnerMap("trades_replacement", [row("b1", "job1_before"), row("a2", "job2_after"), row("b2", "job2_before")]);
    expect(map.job_before?.mediaId).toBe("b2");
    expect(map.job_after?.mediaId).toBe("a2");
  });
});

describe("the compare and set", () => {
  it("stale: a served site that changed after the read is not replaced, and nothing is logged or sent", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const { deps, sent } = harness();
    const racing: PromoteDeps = {
      ...deps,
      sites: {
        ...deps.sites,
        readServed: async (slug) => {
          const served = await deps.sites.readServed(slug);
          return served ? { ...served, ref: "0".repeat(64) } : null;
        },
      },
    };
    const before = digestOfSite();
    expect((await promoteOwnerPhotos(SLUG, racing)).kind).toBe("stale");
    expect(digestOfSite()).toBe(before);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("a held promote lock makes a second promote stale rather than interleaving file swaps", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    writeFileSync(join(siteDir(), "promote.lock"), "1");
    expect((await promoteOwnerPhotos(SLUG, harness().deps)).kind).toBe("stale");
  });
});

describe("ruling B1: a served photo comes down only when the owner asked", () => {
  async function servedCrew(): Promise<{ crew: string; ref: string }> {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const first = await promoteOwnerPhotos(SLUG, harness().deps);
    if (first.kind !== "promoted") throw new Error(first.kind);
    return { crew: ids.crew!, ref: first.ref };
  }

  it.each(["returns nothing", "throws"] as const)(
    "a served photo whose variant read %s: variants_unreadable, and the served site, the ledger and the outbox are unchanged",
    async (mode) => {
      const { crew } = await servedCrew();
      const { ids } = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
      await approve([ids.job1_before!, ids.job1_after!]);
      const before = digestOfSite();
      const ledger = await world.review.siteActions.listBySlug(SLUG);
      const flaky = harness({
        bytes: {
          read: async (args) => {
            if (args.path.includes(`/${crew}/`)) {
              if (mode === "throws") throw new Error("storage timeout");
              return null;
            }
            return world.bytes.read(args);
          },
        },
      });
      const outcome = await promoteOwnerPhotos(SLUG, flaky.deps);
      expect(outcome).toMatchObject({ kind: "refused", reason: "variants_unreadable" });
      expect(digestOfSite()).toBe(before);
      expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
      expect(flaky.sent).toEqual([]);
      expect(existsSync(join(siteDir(), "promote-failure.json"))).toBe(false);
      // Storage answering again, the same run puts the pair up and keeps the crew photo.
      const retried = await promoteOwnerPhotos(SLUG, harness().deps);
      expect(retried).toMatchObject({ kind: "promoted", removed: [] });
    },
  );

  it("a withdrawn served photo comes down, logged on its own grant, and the email says so truthfully", async () => {
    const { crew } = await servedCrew();
    await world.tables.ownerMedia.markWithdrawn(SLUG, crew, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    await world.bytes.remove({ tenantId: world.tenants.get(SLUG)!.tenantId, mediaId: crew });
    const { deps, sent } = harness();
    const outcome = await promoteOwnerPhotos(SLUG, deps);
    expect(outcome).toMatchObject({ kind: "promoted", added: [], removed: [crew] });
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).not.toContain(crew);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data.subject).toBe("1 photo is off your site");
    expect(sent[0]!.data).toMatchObject({ added: 0, removed: 1 });
  });

  it("end to end: a served job pair keeps its place when an earlier job's pair is approved later (no unasked removal)", async () => {
    const second = await sendOwnerPhotos(world, SLUG, ["job2_before", "job2_after"]);
    await approve([second.ids.job2_before!, second.ids.job2_after!]);
    expect(await promoteOwnerPhotos(SLUG, harness().deps)).toMatchObject({ kind: "promoted", added: [second.ids.job2_after, second.ids.job2_before].sort() });
    const first = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approve([first.ids.job1_before!, first.ids.job1_after!]);
    const { deps, sent } = harness();
    const outcome = await promoteOwnerPhotos(SLUG, deps);
    expect(outcome.kind).toBe("unchanged");
    if (outcome.kind === "unchanged") expect(outcome.placed).toEqual([second.ids.job2_after, second.ids.job2_before].sort());
    expect(sent).toEqual([]);
    // Two sends, two approvals and two full promotes with real re-encodes: past
    // the 5 s default under full-suite load. Explicit, never skipped.
  }, 60_000);

  it("owner_photo_below_floor: a served pair the pair floor now refuses is named, never dropped silently, and nothing is written", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approve([ids.job1_before!, ids.job1_after!]);
    expect(await promoteOwnerPhotos(SLUG, harness().deps)).toMatchObject({ kind: "promoted" });
    const before = digestOfSite();
    const actions = (await world.review.siteActions.listBySlug(SLUG)).length;
    // Synthetic: the live row now reads under the 1000 px pair floor (docs/05 section 7).
    world.state.media = world.state.media.map((m) => (m.id === ids.job1_before ? { ...m, width: 900, height: 560 } : m));
    const { deps, sent } = harness();
    const outcome = await promoteOwnerPhotos(SLUG, deps);
    expect(outcome).toMatchObject({ kind: "refused", reason: "owner_photo_below_floor" });
    expect(outcome.kind === "refused" && outcome.detail).toMatch(/before long edge under 1000 px/);
    expect(digestOfSite()).toBe(before);
    expect((await world.review.siteActions.listBySlug(SLUG)).length).toBe(actions);
    expect(sent).toEqual([]);
  });

  it("the floors choose: a pair under the pair floor never hides a later pair that passes, and a hero-kind photo under the hero floor sorts after one that passes", () => {
    const row = (id: string, slot: string, reviewedAt: string, width = 1600, height = 1000) => ({
      id,
      tenantId: "t",
      slug: SLUG,
      slot,
      storagePath: ownerMasterPath("a1111111-1111-4111-8111-111111111111", "b1111111-1111-4111-8111-111111111111")!,
      altText: `Alpha ${slot}`,
      license: "owner_upload" as const,
      reviewStatus: "approved" as const,
      reviewedAt,
      reviewedBy: OPERATOR,
      consentGrantId: "g",
      photoRequestId: "r",
      width,
      height,
      bytes: 1,
      contentSha256: "0".repeat(64),
      clientUploadId: null,
      createdAt: reviewedAt,
    });
    const pairs = [
      row("b1", "job1_before", "2026-09-25T09:00:00.000Z", 900, 560),
      row("a1", "job1_after", "2026-09-25T09:00:00.000Z"),
      row("b2", "job2_before", "2026-09-25T10:00:00.000Z"),
      row("a2", "job2_after", "2026-09-25T10:00:00.000Z"),
    ];
    const map = buildOwnerMap("trades_replacement", pairs);
    expect(map.job_before?.mediaId).toBe("b2");
    expect(map.job_after?.mediaId).toBe("a2");
    // Only under-floor pairs: none enters.
    expect(buildOwnerMap("trades_replacement", pairs.slice(0, 2))).toEqual({});
    // auto_marine's hero takes interior; two bays photos, the earlier one a portrait.
    const bays = [row("i1", "bays", "2026-09-25T09:00:00.000Z", 1000, 1600), row("i2", "bays", "2026-09-25T10:00:00.000Z")];
    expect(buildOwnerMap("auto_marine", bays).interior?.mediaId).toBe("i2");
  });

  it("what is served keeps its place: a later approval for the same kind does not displace it", () => {
    const row = (id: string, slot: string, reviewedAt: string) => ({
      id,
      tenantId: "t",
      slug: SLUG,
      slot,
      storagePath: ownerMasterPath("a1111111-1111-4111-8111-111111111111", "b1111111-1111-4111-8111-111111111111")!,
      altText: `Alpha ${slot}`,
      license: "owner_upload" as const,
      reviewStatus: "approved" as const,
      reviewedAt,
      reviewedBy: OPERATOR,
      consentGrantId: "g",
      photoRequestId: "r",
      width: 1600,
      height: 1000,
      bytes: 1,
      contentSha256: "0".repeat(64),
      clientUploadId: null,
      createdAt: reviewedAt,
    });
    // showroom_retail asks for two interiors; showroom2 is on the site.
    const rows = [row("s1", "showroom1", "2026-09-25T09:00:00.000Z"), row("s2", "showroom2", "2026-09-25T10:00:00.000Z")];
    expect(buildOwnerMap("showroom_retail", rows).interior?.mediaId).toBe("s1");
    expect(buildOwnerMap("showroom_retail", rows, new Set(["s2"])).interior?.mediaId).toBe("s2");
    // The served job pair keeps its place over an earlier-listed complete pair.
    const pairs = [
      row("b1", "job1_before", "2026-09-25T09:00:00.000Z"),
      row("a1", "job1_after", "2026-09-25T09:00:00.000Z"),
      row("b2", "job2_before", "2026-09-25T10:00:00.000Z"),
      row("a2", "job2_after", "2026-09-25T10:00:00.000Z"),
    ];
    expect(buildOwnerMap("trades_replacement", pairs).job_before?.mediaId).toBe("b1");
    expect(buildOwnerMap("trades_replacement", pairs, new Set(["b2", "a2"])).job_before?.mediaId).toBe("b2");
  });
});

describe("item 6: the promote's gate is the shared served-bytes gate, with the owner photos placed", () => {
  it("a promote runs gateServedBytes once over the exact bytes, owners placed beside the stock and the approved map handed to the rendered gate, and stores its report", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    sharedGate.calls.length = 0;
    const outcome = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(outcome.kind).toBe("promoted");
    expect(sharedGate.calls).toHaveLength(1);
    const [{ input, result }] = sharedGate.calls as [(typeof sharedGate.calls)[number]];
    const served = await store.readServedSite(SLUG, roots);
    // Exactly what is now served, and the owner photo placed with the stock.
    expect(input.pages).toEqual(served?.pages);
    expect(input.placed?.filter((p) => p.source === "owner").map((p) => p.mediaId)).toEqual([ids.crew]);
    expect(input.placed?.filter((p) => p.source !== "owner")).toEqual(served?.inputs?.stock);
    // The owner image rule runs inside the shared gate, on the map the promote built.
    expect(input.ownerPhotos).toEqual(served?.inputs?.ownerPhotos);
    expect(Object.values(input.ownerPhotos ?? {}).map((p) => p?.mediaId)).toEqual([ids.crew]);
    // The stored report is the shared gate's, exactly.
    expect(served?.generation.qa.findings).toEqual(result.qa.findings);
    expect(served?.generation.qa.metrics).toEqual(result.qa.metrics);
  });

  it("a blocker the shared gate finds is the promote's refusal (behavior unchanged: qa_failed, nothing swapped)", async () => {
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approve([ids.crew!]);
    const inputsFile = join(siteDir(), "inputs.json");
    const inputs = JSON.parse(readFileSync(inputsFile, "utf8")) as { pages: { sections: { heading?: string }[] }[] };
    inputs.pages[0]!.sections[0]!.heading = `Planted ${String.fromCharCode(0x2014)} blocker`;
    writeFileSync(inputsFile, JSON.stringify(inputs), "utf8");
    sharedGate.calls.length = 0;
    const outcome = await promoteOwnerPhotos(SLUG, harness().deps);
    expect(outcome.kind).toBe("qa_failed");
    expect(sharedGate.calls).toHaveLength(1);
    const blockers = sharedGate.calls[0]!.result.qa.findings.filter((f) => f.severity === "blocker");
    expect(blockers.length).toBeGreaterThan(0);
    expect(outcome.kind === "qa_failed" ? outcome.findings : []).toEqual(blockers);
  });
});

