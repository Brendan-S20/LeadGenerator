import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts } from "@/lib/schemas/site";
import { INDEXABLE_HEADER } from "@/middleware";
import { loadProspect, promoteServedSite, readServedSite, recordPromoteFailure, saveProspect } from "@/app/_lib/sites/store";
import { requestSite } from "@/app/_lib/sites/generate";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { publishOutreach, publishReadiness } from "@/app/_lib/publish/outreach";
import { confirmReview, ownerPublishView } from "@/app/_lib/publish/review";
import { publishStore } from "@/app/_lib/publish/store";
import { livePublishSwap } from "@/app/_lib/publish/media-republish";
import { indexingStore } from "@/app/_lib/indexing/store";
import { activePlan } from "@/app/_lib/publish/testing";
import { promoteOwnerPhotos, type PromoteDeps } from "@/app/_lib/photos/promote";
import { approvePhotos } from "@/app/_lib/photos/review";
import { photoWorld, sendOwnerPhotos, type PhotoWorld } from "@/app/_lib/photos/testing";
import { promoteDepsFor } from "@/app/_lib/photos/wiring";
import { GET } from "./route";

/**
 * A live site stays up through a photo swap, and a live site whose served
 * version no publish names can be published again (ADR-0034). Files mode end
 * to end: generate, review, publish, then swap and read the public host.
 */

// Real generation and several full renders per test: slower than the default 5s on a loaded runner.
vi.setConfig({ testTimeout: 60_000 });

// The publish gate's one rule the promote's own gate never runs, as a switch.
// These tenants are fixture replays, so it passes them unless a test blocks it.
const publishGate = vi.hoisted(() => ({ block: false }));
vi.mock("@/app/_lib/publish/fixture-copy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_lib/publish/fixture-copy")>()),
  fixtureCopyCheck: () => (publishGate.block ? { ok: false as const, rule: "fixture_copy" } : { ok: true as const }),
}));

const AT = new Date("2026-10-17T21:00:00.000Z");
const OPERATOR = "Test Operator";
const DIRS = ["PROSPECTS", "SITES", "SUBSCRIPTIONS", "PUBLISH", "INDEXING"] as const;

const TRADES = [
  { trade: "roofing", slug: "alpha-roofing", fixture: "vandenberg-roofing", slots: ["crew", "job1_before", "job1_after"] },
  { trade: "plumbing", slug: "beta-plumbing", fixture: "wendlecote-plumbing", slots: ["crew"] },
] as const;
type Trade = (typeof TRADES)[number];

let dir: string;
let world: PhotoWorld;

beforeEach(() => {
  publishGate.block = false;
  dir = mkdtempSync(join(tmpdir(), "northlight-live-swap-"));
  for (const k of DIRS) process.env[`NORTHLIGHT_${k}_DIR`] = join(dir, k.toLowerCase());
  world = photoWorld();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of DIRS) delete process.env[`NORTHLIGHT_${k}_DIR`];
});

const host = (slug: string) => `${slug}.customerready.app`;

async function visit(slug: string): Promise<{ status: number; html: string }> {
  const req = new NextRequest(new URL(`http://${host(slug)}/`), {
    headers: new Headers({ host: host(slug), "x-northlight-slug": slug, [INDEXABLE_HEADER]: "1" }),
  });
  const res = await GET(req, { params: Promise.resolve({ path: undefined }) });
  return { status: res.status, html: await res.text() };
}

async function generate({ slug, fixture }: Trade, { withProof = true } = {}): Promise<void> {
  const root = join(process.cwd(), "src/lib/pipeline/__fixtures__", fixture);
  const raw = JSON.parse(readFileSync(join(root, "facts.json"), "utf8")) as Record<string, unknown>;
  const facts = BusinessFacts.parse({ ...raw, sample: false });
  const proofFile = join(root, "proof.json");
  const fixtureProof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  const proof = {
    ...fixtureProof,
    aggregateProvenance: "owner_supplied" as const,
    reviews: fixtureProof.reviews.map((r) => ({ ...r, provenance: "owner_supplied" as const, suppliedOn: "2026-10-01" })),
  };
  await saveProspect({ slug, facts, proof: withProof ? proof : { ...proof, reviews: [], aggregateProvenance: undefined, averageRating: undefined, reviewCount: undefined } });
  setProviders({ models: fakeModelProvider(root), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const outcome = await requestSite(slug, { stockPort: null, timeoutMs: 20_000 });
  expect(outcome.status).toBe("ready");
}

async function ownerPublishes(slug: string) {
  await confirmReview(slug, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT });
  return publishSite(slug, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
}

async function publishedSite(trade: Trade): Promise<void> {
  await generate(trade);
  await overwriteSubscription(activePlan(trade.slug));
  const published = await ownerPublishes(trade.slug);
  expect(published.ok ? "ok" : [published.reason, ...published.rules].join(" ")).toBe("ok");
  expect((await visit(trade.slug)).status).toBe(200);
}

/** The promote over the in-memory photo world, with this process's own live publish step. */
function promoteDeps(): PromoteDeps {
  const wired = promoteDepsFor("files", { NORTHLIGHT_OWNER_BYTES: "memory" });
  return {
    ...wired,
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    sites: {
      readServed: (slug) => readServedSite(slug),
      promote: (slug, args) => promoteServedSite(slug, args),
      recordFailure: (slug, failure) => recordPromoteFailure(slug, failure),
    },
    prospect: async (slug) => loadProspect(slug),
    recipient: async () => "owner@alpha.example",
    siteLink: async (slug) => `https://${host(slug)}/?k=v1.test`,
    email: { async send() {} },
    replyTo: "photos@northlight.test",
    gallery: undefined,
    now: () => world.now,
  };
}

const review = () => ({ tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });

async function approveNewPhotos(trade: Trade): Promise<string[]> {
  const ids = Object.values((await sendOwnerPhotos(world, trade.slug, trade.slots)).ids);
  await approvePhotos(trade.slug, ids, OPERATOR, review());
  return ids;
}

async function withdraw(slug: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    const row = (await world.tables.ownerMedia.getById(slug, id))!;
    await world.bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
    await world.tables.ownerMedia.markWithdrawn(slug, id, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
  }
}

/** A swap nothing published: the same pages under a new version. */
async function swapWithoutPublish(slug: string): Promise<void> {
  const served = (await readServedSite(slug))!;
  const result = await promoteServedSite(slug, {
    replaces: served.ref,
    site: { pages: served.pages, inputs: served.inputs!, generation: { ...served.generation, finishedAt: new Date(AT.getTime() + 60_000).toISOString() } },
  });
  expect(result.outcome).not.toBe("stale");
  expect((await visit(slug)).status).toBe(503);
}

const lastPublish = (slug: string) => publishStore().latestEvent(slug, "publish");

describe.each(TRADES)("approving photos on a live $trade site", (trade) => {
  it("answers 200 before and after, with the photos on the public page", async () => {
    await publishedSite(trade);
    const ids = await approveNewPhotos(trade);

    const outcome = await promoteOwnerPhotos(trade.slug, promoteDeps());

    expect(outcome.kind).toBe("promoted");
    const after = await visit(trade.slug);
    expect(after.status).toBe(200);
    for (const id of ids) expect(after.html).toContain(id);
    expect((await lastPublish(trade.slug))?.siteRef).toBe((await readServedSite(trade.slug))?.ref);
  });
});

const [ROOFING] = TRADES;

describe("a version the publish gate refuses", () => {
  it("is never swapped in: the old version keeps serving and the failure is recorded", async () => {
    await publishedSite(ROOFING);
    const before = await readServedSite(ROOFING.slug);
    const ids = await approveNewPhotos(ROOFING);
    publishGate.block = true;

    const outcome = await promoteOwnerPhotos(ROOFING.slug, promoteDeps());

    publishGate.block = false;
    expect(outcome).toMatchObject({ kind: "qa_failed", findings: [{ rule: "fixture_copy" }] });
    expect((await readServedSite(ROOFING.slug))?.ref).toBe(before?.ref);
    const after = await visit(ROOFING.slug);
    expect(after.status).toBe(200);
    for (const id of ids) expect(after.html).not.toContain(id);
    expect(readFileSync(join(dir, "sites", ROOFING.slug, "promote-failure.json"), "utf8")).toContain("fixture_copy");
  });
});

describe("a withdrawn photo on a live site", () => {
  async function liveWithPhotos(): Promise<string[]> {
    await publishedSite(ROOFING);
    const ids = await approveNewPhotos(ROOFING);
    await promoteOwnerPhotos(ROOFING.slug, promoteDeps());
    expect((await visit(ROOFING.slug)).status).toBe(200);
    return ids;
  }

  it("comes off with the site still up when the new version passes", async () => {
    const ids = await liveWithPhotos();
    await withdraw(ROOFING.slug, ids);

    await promoteOwnerPhotos(ROOFING.slug, promoteDeps());

    const after = await visit(ROOFING.slug);
    expect(after.status).toBe(200);
    for (const id of ids) expect(after.html).not.toContain(id);
  });

  it("never keeps serving to keep the site up when the new version is refused", async () => {
    const ids = await liveWithPhotos();
    await withdraw(ROOFING.slug, ids);
    publishGate.block = true;

    const outcome = await promoteOwnerPhotos(ROOFING.slug, promoteDeps());

    publishGate.block = false;
    expect(outcome.kind).toBe("promoted");
    const after = await visit(ROOFING.slug);
    expect(after.status).toBe(503);
    for (const id of ids) expect(after.html).not.toContain(id);
  });
});

describe("a live site whose served version no publish names", () => {
  it("the owner can review it and publish it, and then it is already live", async () => {
    await publishedSite(ROOFING);
    await swapWithoutPublish(ROOFING.slug);

    const view = await ownerPublishView(ROOFING.slug, { state: "active" }, { root: "customerready.app", token: "v1.test" }, { live: true });
    expect(view.kind).toBe("review");

    expect(await ownerPublishes(ROOFING.slug)).toMatchObject({ ok: true, ref: (await readServedSite(ROOFING.slug))?.ref });
    expect((await visit(ROOFING.slug)).status).toBe(200);
    expect((await publishStore().state(ROOFING.slug)).status).toBe("live");
    expect(await ownerPublishes(ROOFING.slug)).toMatchObject({ ok: false, reason: "already_live" });
  });

  it("still needs a review of the new version", async () => {
    await publishedSite(ROOFING);
    await swapWithoutPublish(ROOFING.slug);

    const outcome = await publishSite(ROOFING.slug, "operator:op1", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });

    expect(outcome).toMatchObject({ ok: false, reason: "review_stale" });
    expect((await visit(ROOFING.slug)).status).toBe(503);
  });

  it("keeps the gate and the take-down hold", async () => {
    await publishedSite(ROOFING);
    await swapWithoutPublish(ROOFING.slug);
    publishGate.block = true;
    expect(await ownerPublishes(ROOFING.slug)).toMatchObject({ ok: false, reason: "qa_blocked" });
    publishGate.block = false;
    const held = await publishSite(ROOFING.slug, "owner:acct_alpha", { live: true, openTakedowns: async () => 1 });
    expect(held).toMatchObject({ ok: false, reason: "takedown_requested" });
    expect((await visit(ROOFING.slug)).status).toBe(503);
  });

  it("an operator can publish an unclaimed outreach site again, still as outreach", async () => {
    // Outreach carries no reviews, so this tenant is generated without proof.
    await generate(ROOFING, { withProof: false });
    const deps = { live: true, factsGate: async () => ({ kind: "off" as const }), now: () => AT };
    expect(await publishOutreach(ROOFING.slug, "operator:op1", deps)).toMatchObject({ ok: true });
    await swapWithoutPublish(ROOFING.slug);

    expect((await publishReadiness(ROOFING.slug, deps)).blockers.map((b) => b.code)).not.toContain("already_live");
    expect(await publishOutreach(ROOFING.slug, "operator:op1", deps)).toMatchObject({ ok: true });

    expect((await visit(ROOFING.slug)).status).toBe(200);
    expect((await lastPublish(ROOFING.slug))?.result).toBe("outreach");
    expect(await publishOutreach(ROOFING.slug, "operator:op1", deps)).toMatchObject({ ok: false, reason: "already_live" });
  });
});

const outreachDeps = { live: true, factsGate: async () => ({ kind: "off" as const }), now: () => AT };
const unpaid = () => overwriteSubscription(activePlan(ROOFING.slug, { state: "claimed", live: undefined, tier: undefined }));
const shown = (html: string, ids: readonly string[]) => ids.filter((id) => html.includes(id)).length;

async function outreachSite(): Promise<void> {
  // Outreach carries no reviews, so this tenant is generated without proof.
  await generate(ROOFING, { withProof: false });
  expect(await publishOutreach(ROOFING.slug, "operator:op1", outreachDeps)).toMatchObject({ ok: true });
}

describe("owner photos on a live outreach site", () => {
  it.each([
    ["no plan", unpaid, "plan_not_active", undefined],
    ["a test-mode plan", () => overwriteSubscription(activePlan(ROOFING.slug, { live: false })), "test_mode", undefined],
    ["a plan that cannot be read", unpaid, "publish_check_failed", async () => Promise.reject(new Error("down"))],
  ] as const)("are refused with %s", async (_name, seed, rule, subscription) => {
    await outreachSite();
    await seed();
    const ids = await approveNewPhotos(ROOFING);
    const deps = promoteDeps();

    const outcome = await promoteOwnerPhotos(ROOFING.slug, subscription ? { ...deps, livePublish: livePublishSwap({ subscription }) } : deps);

    expect(outcome).toMatchObject({ kind: "qa_failed", findings: [{ rule }] });
    const after = await visit(ROOFING.slug);
    expect(after.status).toBe(200);
    expect(shown(after.html, ids)).toBe(0);
  });

  it("apply on the next photo run after the owner subscribes, not by the purchase alone", async () => {
    await outreachSite();
    await unpaid();
    const ids = await approveNewPhotos(ROOFING);
    await promoteOwnerPhotos(ROOFING.slug, promoteDeps());

    await overwriteSubscription(activePlan(ROOFING.slug));
    expect(shown((await visit(ROOFING.slug)).html, ids)).toBe(0);
    expect((await promoteOwnerPhotos(ROOFING.slug, promoteDeps())).kind).toBe("promoted");

    const after = await visit(ROOFING.slug);
    expect(after.status).toBe(200);
    expect(shown(after.html, ids)).toBe(ids.length);
  });

  it("still come off when withdrawn after the plan has ended", async () => {
    await outreachSite();
    await overwriteSubscription(activePlan(ROOFING.slug));
    const ids = await approveNewPhotos(ROOFING);
    await promoteOwnerPhotos(ROOFING.slug, promoteDeps());
    await unpaid();
    await withdraw(ROOFING.slug, ids.slice(0, 1));

    expect((await promoteOwnerPhotos(ROOFING.slug, promoteDeps())).kind).toBe("promoted");

    expect((await visit(ROOFING.slug)).html).not.toContain(ids[0]);
    expect((await readServedSite(ROOFING.slug))?.pages["/"]).not.toContain(ids[0]);
  });
});

describe("the search-listing approval", () => {
  const approve = () => indexingStore().approve(ROOFING.slug, { actor: "operator:op1", paths: ["/"], at: AT });
  const approved = async () => (await indexingStore().state(ROOFING.slug)).approvedAt !== null;
  const unreadable = { state: async () => Promise.reject(new Error("down")) } as never;
  const owner = { live: true, factsGate: async () => ({ kind: "off" as const }), pause: async () => null, now: () => AT };

  const paths = [
    ["owner", () => publishedSite(ROOFING), (indexing?: never) => publishSite(ROOFING.slug, "owner:acct_alpha", { ...owner, indexing })],
    ["outreach", outreachSite, (indexing?: never) => publishOutreach(ROOFING.slug, "operator:op1", { ...outreachDeps, indexing })],
  ] as const;

  it.each(paths)("is cleared when the %s path publishes a live site again", async (path, seed, publishAgain) => {
    await seed();
    await approve();
    await swapWithoutPublish(ROOFING.slug);
    if (path === "owner") await confirmReview(ROOFING.slug, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT });

    expect(await publishAgain()).toMatchObject({ ok: true });

    expect(await approved()).toBe(false);
  });

  it.each(paths)("refuses the %s path, writing no publish row, when it cannot be cleared", async (path, seed, publishAgain) => {
    await seed();
    await swapWithoutPublish(ROOFING.slug);
    if (path === "owner") await confirmReview(ROOFING.slug, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT });
    const before = await lastPublish(ROOFING.slug);

    expect(await publishAgain(unreadable)).toMatchObject({ ok: false, reason: "unavailable" });

    expect(await lastPublish(ROOFING.slug)).toEqual(before);
    expect((await visit(ROOFING.slug)).status).toBe(503);
  });

  it("stays through a photo swap that publishes itself", async () => {
    await publishedSite(ROOFING);
    await approve();
    await approveNewPhotos(ROOFING);

    expect((await promoteOwnerPhotos(ROOFING.slug, promoteDeps())).kind).toBe("promoted");

    expect(await approved()).toBe(true);
  });
});
