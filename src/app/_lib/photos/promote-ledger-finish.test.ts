import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * docs/03 INV-14, "Ruling 2026-09-27, the promote's unfinished earlier
 * ledger" (INV-1, INV-2). When the live version's owner-photo change is
 * missing action_log rows and a new promote swaps in another change, the
 * promote finishes the live version's rows first (only the missing ids,
 * grouped by grant, performed at that version's finishedAt), refuses
 * `owner_ledger_pending` only if that write throws, and one email covers both
 * changes, counted by id against what is live at send time.
 *
 * The lost ledger write is a real failure: `siteActions.insert` throws during
 * the first promote, after its swap. Files backend, pinned before any store
 * loads. Every image is synthetic (`./testing.ts`, U6).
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

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { ownerLedgerMissing, ownerLedgerUnfinished, promoteOwnerPhotos } = await import("./promote");
const { approvePhotos } = await import("./review");
const { photoWorld, sendOwnerPhotos } = await import("./testing");
const { collectDashboard } = await import("@/app/_lib/ops/dashboard");
type PromoteDeps = import("./promote").PromoteDeps;
type PhotoEmailMessage = import("./email").PhotoEmailMessage;
type PhotoWorld = import("./testing").PhotoWorld;
type SitePhotoActionRow = import("./review-tables").SitePhotoActionRow;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
const SLOW = 60_000;
const V1_AT = new Date("2026-09-25T10:00:00.000Z");
const V2_AT = new Date("2026-09-26T15:30:00.000Z");

let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let world: PhotoWorld;

function harness(over: { failInsert?: boolean } = {}): { deps: PromoteDeps; sent: PhotoEmailMessage[] } {
  const sent: PhotoEmailMessage[] = [];
  const siteActions = over.failInsert
    ? {
        ...world.review.siteActions,
        insert: async () => {
          throw new TypeError("ledger down");
        },
      }
    : world.review.siteActions;
  const deps: PromoteDeps = {
    tables: world.tables,
    review: { ...world.review, siteActions },
    bytes: world.bytes,
    sites: {
      readServed: (slug) => store.readServedSite(slug, roots),
      promote: (slug, args) => store.promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => store.loadProspect(slug, roots),
    recipient: async () => "owner@alpha-roofing.test",
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email: {
      async send(message) {
        sent.push(message);
      },
    },
    replyTo: "photos@northlight.test",
    now: () => world.now,
  };
  return { deps, sent };
}

async function approve(ids: string[]): Promise<void> {
  const report = await approvePhotos(SLUG, ids, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(report.moved.length + report.already.length).toBe(ids.length);
}

const siteDigest = () => {
  const d = join(roots.sitesRoot, SLUG);
  return createHash("sha256").update(readFileSync(join(d, "pages.json"))).update(readFileSync(join(d, "generation.json"))).digest("hex");
};

const refOf = (row: SitePhotoActionRow) => (row.payload as { siteRef?: string }).siteRef;

/** V1: the crew photo X put up on the live site, the swap landed, and its ledger write threw. No row, no email. */
async function v1WithNoRow(): Promise<{ x: string; xGrant: string; v1: string; v1FinishedAt: string }> {
  const { ids, grantId } = await sendOwnerPhotos(world, SLUG, ["crew"]);
  const x = ids.crew as string;
  await approve([x]);
  world.now = V1_AT;
  const failing = harness({ failInsert: true });
  await expect(promoteOwnerPhotos(SLUG, failing.deps)).rejects.toThrow("ledger down");
  const served = await store.readServedSite(SLUG, roots);
  expect(served?.inputs?.ownerChange).toEqual({ added: [x], removed: [] });
  expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
  expect(failing.sent).toEqual([]);
  return { x, xGrant: grantId, v1: served!.ref, v1FinishedAt: served!.generation.finishedAt };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-ledger-finish-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  world = photoWorld();
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await store.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
}, SLOW);

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("finish first: the live version's missing rows are written before a new change swaps in", () => {
  it("V1 put X up with no row, Y is newly approved: V1's row at V1's finish time, then V2's row for Y, and one email counting both", async () => {
    const { x, xGrant, v1, v1FinishedAt } = await v1WithNoRow();
    expect(v1FinishedAt).toBe(V1_AT.toISOString());
    // Y: the job 1 before and after, sent later under their own grant. The
    // vandenberg pack's only single placeable kind is the crew photo, so Y
    // is a pair and the count is 3 (X plus Y's two), all by id.
    const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    const y = [second.ids.job1_before as string, second.ids.job1_after as string].sort();
    await approve(y);
    world.now = V2_AT;

    const { deps, sent } = harness();
    const outcome = await promoteOwnerPhotos(SLUG, deps);
    if (outcome.kind !== "promoted") throw new Error(JSON.stringify(outcome));
    expect(outcome.added).toEqual(y);
    expect(outcome.ref).not.toBe(v1);

    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(2);
    // V1's row first, on X's grant, performed when V1 went live (not now).
    expect(rows[0]).toMatchObject({
      consentGrantId: xGrant,
      target: `site:${v1}`,
      payload: { siteRef: v1, added: [x], removed: [] },
      performedAt: V1_AT.toISOString(),
    });
    expect(rows[1]).toMatchObject({
      consentGrantId: second.grantId,
      target: `site:${outcome.ref}`,
      payload: { siteRef: outcome.ref, added: y, removed: [] },
      performedAt: V2_AT.toISOString(),
    });
    // One email, both changes, counted by id against what is live now.
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 3, removed: 0 });
    expect(sent[0]!.data.subject).toBe("3 of your photos are up");
    expect(rows.every((r) => r.notifiedAt === V2_AT.toISOString())).toBe(true);
    expect(outcome.notify).toEqual({ rows: 2, notified: true });

    // Both versions finished: V2 is live and its rows carry every id it changed.
    const live = await store.readServedSite(SLUG, roots);
    expect(live?.ref).toBe(outcome.ref);
    expect(ownerLedgerUnfinished(live!.ref, live!.inputs!.ownerChange, rows)).toBe(false);
    expect(ownerLedgerUnfinished(v1, { added: [x], removed: [] }, rows)).toBe(false);
  }, SLOW);

  it("the finish write throws: owner_ledger_pending naming V1, V1 still live, nothing rendered, swapped, logged or sent", async () => {
    const { v1 } = await v1WithNoRow();
    const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approve(Object.values(second.ids));
    world.now = V2_AT;
    const before = siteDigest();

    const failing = harness({ failInsert: true });
    const outcome = await promoteOwnerPhotos(SLUG, failing.deps);
    expect(outcome).toMatchObject({ kind: "refused", reason: "owner_ledger_pending" });
    if (outcome.kind === "refused") expect(outcome.detail).toContain(`(${v1})`);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(v1);
    expect(siteDigest()).toBe(before);
    expect(existsSync(join(roots.sitesRoot, SLUG, "promote-failure.json"))).toBe(false);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(failing.sent).toEqual([]);

    // The ledger answering again, the same command finishes V1 and puts Y up.
    const retry = harness();
    const again = await promoteOwnerPhotos(SLUG, retry.deps);
    expect(again).toMatchObject({ kind: "promoted" });
    expect((await world.review.siteActions.listBySlug(SLUG)).map(refOf)).toEqual([v1, (again as { ref: string }).ref]);
    expect(retry.sent).toHaveLength(1);
  }, SLOW);

  it("the unchanged branch finishes too: a re-run with nothing new writes V1's row at V1's finish time, then the email", async () => {
    const { x, v1 } = await v1WithNoRow();
    world.now = V2_AT;
    const { deps, sent } = harness();
    expect(await promoteOwnerPhotos(SLUG, deps)).toMatchObject({ kind: "unchanged", placed: [x] });
    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payload: { siteRef: v1, added: [x], removed: [] }, performedAt: V1_AT.toISOString(), notifiedAt: V2_AT.toISOString() });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ added: 1, removed: 0 });
  }, SLOW);
});

/** CF2's needs-attention group, read over this test's store and ledger. */
async function cf2Rows() {
  const view = await collectDashboard(
    { ...roots, subscriptionsRoot: join(dir, "subscriptions"), interestRoot: join(dir, "interest"), outboxRoot: join(dir, "outbox") },
    {
      backend: "files",
      stockLibrary: async () => ({ state: "files", providerLink: { label: "Pexels", url: "https://www.pexels.com" } }),
      uploads: async () => ({ state: "not_wired" }),
      siteActionsFor: (slug) => world.review.siteActions.listBySlug(slug),
      ledger: () => null,
      now: () => world.now,
      env: { OPS_ALERT_TO: "alerts@thenorth.example", CRON_SECRET: "s".repeat(32) },
      alertSender: () => ({}),
    },
  );
  return view.needsAttention.ownerLedger.rows;
}

describe("CF4: the finish runs before every other refusal, because a row needs neither facts nor a sender", () => {
  it("facts edited after V1's unlogged change: V1's row is written at V1's finish, then the promote refuses inputs_changed, and CF2 lists nothing", async () => {
    const { x, xGrant, v1 } = await v1WithNoRow();
    expect(await cf2Rows()).toHaveLength(1);
    const record = await store.loadProspect(SLUG, roots);
    await store.saveProspect({ ...record!, facts: { ...record!.facts, phone: "(616) 555-0199" } }, roots);
    world.now = V2_AT;
    const before = siteDigest();

    const { deps, sent } = harness();
    expect(await promoteOwnerPhotos(SLUG, deps)).toMatchObject({ kind: "refused", reason: "inputs_changed" });
    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      consentGrantId: xGrant,
      target: `site:${v1}`,
      payload: { siteRef: v1, added: [x], removed: [] },
      performedAt: V1_AT.toISOString(),
      notifiedAt: null,
    });
    // Nothing else of the run: V1 still live, untouched, no email, no failure record.
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(v1);
    expect(siteDigest()).toBe(before);
    expect(existsSync(join(roots.sitesRoot, SLUG, "promote-failure.json"))).toBe(false);
    expect(sent).toEqual([]);
    expect(await cf2Rows()).toEqual([]);
  }, SLOW);

  it("no email sender: V1's row is written at V1's finish and left unnotified for the 36-hour alert, then the promote refuses no_email_sender", async () => {
    const { x, v1 } = await v1WithNoRow();
    world.now = V2_AT;
    const before = siteDigest();

    const { deps } = harness();
    expect(await promoteOwnerPhotos(SLUG, { ...deps, email: null })).toMatchObject({ kind: "refused", reason: "no_email_sender" });
    const rows = await world.review.siteActions.listBySlug(SLUG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payload: { siteRef: v1, added: [x], removed: [] }, performedAt: V1_AT.toISOString(), notifiedAt: null });
    expect(siteDigest()).toBe(before);
    expect(await cf2Rows()).toEqual([]);
  }, SLOW);

  it("the finish throws with facts edited: the refusal is owner_ledger_pending, not inputs_changed, and nothing is written", async () => {
    const { v1 } = await v1WithNoRow();
    const record = await store.loadProspect(SLUG, roots);
    await store.saveProspect({ ...record!, facts: { ...record!.facts, phone: "(616) 555-0199" } }, roots);
    world.now = V2_AT;
    const failing = harness({ failInsert: true });
    const outcome = await promoteOwnerPhotos(SLUG, { ...failing.deps, email: null });
    expect(outcome).toMatchObject({ kind: "refused", reason: "owner_ledger_pending" });
    if (outcome.kind === "refused") expect(outcome.detail).toContain(`(${v1})`);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
  }, SLOW);
});

describe("unfinished is per photo id, not per ref", () => {
  const row = (payload: Record<string, unknown>): SitePhotoActionRow =>
    ({ id: "r", consentGrantId: "g", class: "site_photos", action: "site_photos.promote", target: "site:v", payload, performedAt: "t", notifiedAt: null }) as unknown as SitePhotoActionRow;

  it("one row naming the ref does not finish ids it does not carry", () => {
    const change = { added: ["a", "b"], removed: ["c"] };
    expect(ownerLedgerUnfinished("v", change, [row({ siteRef: "v", added: ["a"], removed: [] })])).toBe(true);
    expect(ownerLedgerMissing("v", change, [row({ siteRef: "v", added: ["a"], removed: [] })])).toEqual({ added: ["b"], removed: ["c"] });
  });

  it("an id on the wrong side, or on a row naming another version, is still missing", () => {
    const change = { added: ["a"], removed: ["b"] };
    expect(ownerLedgerMissing("v", change, [row({ siteRef: "v", added: ["b"], removed: ["a"] })])).toEqual({ added: ["a"], removed: ["b"] });
    expect(ownerLedgerMissing("v", change, [row({ siteRef: "older", added: ["a"], removed: ["b"] })])).toEqual({ added: ["a"], removed: ["b"] });
  });

  it("finished when every id is on its side of some row naming the ref, across rows", () => {
    const change = { added: ["a", "b"], removed: ["c"] };
    const rows = [row({ siteRef: "v", added: ["a"], removed: ["c"] }), row({ siteRef: "v", added: ["b"], removed: [] })];
    expect(ownerLedgerUnfinished("v", change, rows)).toBe(false);
    expect(ownerLedgerUnfinished("v", undefined, [])).toBe(false);
    expect(ownerLedgerUnfinished("v", { added: [], removed: [] }, [])).toBe(false);
  });
});
