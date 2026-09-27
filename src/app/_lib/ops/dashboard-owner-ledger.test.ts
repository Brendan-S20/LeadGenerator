import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * Compliance condition CF2 (docs/03 INV-14, "the regenerate carry-forward",
 * sprint gg), end to end in files mode: a live version whose owner-photo
 * change no action_log row names lists under needs-attention on /ops, with
 * where to look and the command that finishes it, and running exactly that
 * command (the photos promote re-run, through the operator CLI) writes the
 * rows and clears the listing. The loss of the ledger write after the swap is
 * simulated by dropping the rows the promote wrote, which is the state a
 * failed insert leaves.
 *
 * Every image is synthetic (`../photos/testing.ts`, U6).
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
const { promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
const { approvePhotos } = await import("@/app/_lib/photos/review");
const { photoWorld, sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
const { runPhotoLinkCli } = await import("@/app/_lib/photos/cli");
const { collectDashboard } = await import("./dashboard");
const { NeedsAttention } = await import("@/app/control/ops/_components/dashboard-sections");
type PromoteDeps = import("@/app/_lib/photos/promote").PromoteDeps;
type PhotoWorld = import("@/app/_lib/photos/testing").PhotoWorld;
type OpsRoots = import("./roots").OpsRoots;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const OPERATOR = "Test Operator";
// Each case generates a site and re-encodes owner photos: well past the 5 s
// default under full-suite load. Explicit, never skipped.
const SLOW = 60_000;

let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let opsRoots: OpsRoots;
let world: PhotoWorld;

function promoteDeps(): PromoteDeps {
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
    recipient: async () => "owner@alpha-roofing.test",
    siteLink: async (slug) => `https://${slug}.customerready.app/?k=v1.test`,
    email: { async send() {} },
    replyTo: "photos@northlight.test",
    now: () => world.now,
  };
}

/** The operator CLI exactly as `scripts/photo-link.ts` binds it, over this world. */
async function photoLink(argv: string[]): Promise<number> {
  const io = { out: () => undefined, err: () => undefined };
  return runPhotoLinkCli(argv, io, {
    backend: "files",
    env: {},
    tables: () => world.tables,
    tenant: world.tenant,
    bytes: () => world.bytesStore,
    review: () => world.review,
    reviewBytes: () => world.bytes,
    promote: promoteDeps,
    now: () => world.now,
  });
}

async function dashboard() {
  return collectDashboard(opsRoots, {
    backend: "files",
    stockLibrary: async () => ({ state: "files", providerLink: { label: "Pexels", url: "https://www.pexels.com" } }),
    uploads: async () => ({ state: "not_wired" }),
    siteActionsFor: (slug) => world.review.siteActions.listBySlug(slug),
    ledger: () => null,
    now: () => world.now,
    env: { OPS_ALERT_TO: "alerts@thenorth.example", CRON_SECRET: "s".repeat(32) },
    alertSender: () => ({}),
  });
}

/** Up on the live site through approve plus the promote, with its ledger row. */
async function servedCrew(): Promise<string> {
  const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
  const crew = ids.crew as string;
  await approvePhotos(SLUG, [crew], OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  expect(await promoteOwnerPhotos(SLUG, promoteDeps())).toMatchObject({ kind: "promoted", added: [crew] });
  return crew;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-cf2-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  opsRoots = { ...roots, subscriptionsRoot: join(dir, "subscriptions"), interestRoot: join(dir, "interest"), outboxRoot: join(dir, "outbox") };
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

describe("CF2: an owner-photo change on the live version with no action_log row lists under needs-attention", () => {
  it("a finished ledger lists nothing", async () => {
    await servedCrew();
    const view = await dashboard();
    expect(view.needsAttention.ownerLedger).toEqual({ modeled: true, rows: [], problem: null });
  }, SLOW);

  it("a photo put up whose row did not write lists with where to look and what finishes it; running that command clears it", async () => {
    const crew = await servedCrew();
    const served = await store.readServedSite(SLUG, roots);
    world.state.actions = [];

    const view = await dashboard();
    const rows = view.needsAttention.ownerLedger.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ slug: SLUG, primary: SLUG, href: `/ops/prospects/${SLUG}`, at: served?.generation.finishedAt });
    expect(rows[0]?.secondary).toContain(`The live version (${served?.ref}) put 1 owner photo up; no action_log row names it (INV-1), so the owner has not been emailed.`);
    expect(rows[0]?.cli).toBe(
      `re-run the photos promote: npm run photo-link -- ${SLUG} --approve ${crew} --operator "First Last"; it writes the missing rows, then the photo email`,
    );
    expect(view.needsAttention.total).toBeGreaterThanOrEqual(1);
    const html = renderToStaticMarkup(createElement(NeedsAttention, { view }));
    expect(html).toContain("Owner photo changes with no action_log row");
    expect(html).toContain(`npm run photo-link -- ${SLUG} --approve ${crew}`);
    expect(html).not.toContain("<form");

    // What finishes it: exactly the command the row names.
    expect(await photoLink([SLUG, "--approve", crew, "--operator", OPERATOR])).toBe(0);
    const actions = await world.review.siteActions.listBySlug(SLUG);
    expect(actions.map((a) => (a.payload as { siteRef?: string }).siteRef)).toEqual([served?.ref]);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(served?.ref);
    expect((await dashboard()).needsAttention.ownerLedger.rows).toEqual([]);
  }, SLOW);

  it("a takedown whose row did not write names --withdraw, and the re-run withdraw finishes it", async () => {
    const crew = await servedCrew();
    expect(await photoLink([SLUG, "--withdraw", crew, "--operator", OPERATOR])).toBe(0);
    const served = await store.readServedSite(SLUG, roots);
    expect(served?.inputs?.ownerChange).toEqual({ added: [], removed: [crew] });
    // Keep the first promote's row; lose the takedown's.
    world.state.actions = (world.state.actions ?? []).filter((a) => (a.payload as { siteRef?: string }).siteRef !== served?.ref);

    const rows = (await dashboard()).needsAttention.ownerLedger.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.secondary).toContain("took 1 owner photo down");
    expect(rows[0]?.cli).toContain(`npm run photo-link -- ${SLUG} --withdraw ${crew} --operator "First Last"`);

    expect(await photoLink([SLUG, "--withdraw", crew, "--operator", OPERATOR])).toBe(0);
    expect((await dashboard()).needsAttention.ownerLedger.rows).toEqual([]);
  }, SLOW);

  it("two grants, one row written: listed per photo id, and the re-run writes only the missing grant's row, at the version's finish time", async () => {
    // One promote puts up photos sent under two grants: the crew photo, then a job pair sent later.
    const first = await sendOwnerPhotos(world, SLUG, ["crew"]);
    const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    const all = [first.ids.crew as string, second.ids.job1_before as string, second.ids.job1_after as string];
    await approvePhotos(SLUG, all, OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const promoted = await promoteOwnerPhotos(SLUG, promoteDeps());
    expect(promoted).toMatchObject({ kind: "promoted", added: [...all].sort() });
    const served = await store.readServedSite(SLUG, roots);
    const written = await world.review.siteActions.listBySlug(SLUG);
    expect(written.map((a) => a.consentGrantId).sort()).toEqual([first.grantId, second.grantId].sort());
    // The second grant's insert is the one that failed: keep only the first grant's row.
    world.state.actions = (world.state.actions ?? []).filter((a) => a.consentGrantId === first.grantId);

    const rows = (await dashboard()).needsAttention.ownerLedger.rows;
    expect(rows).toHaveLength(1);
    // The version's ownerChange lists ids sorted; the missing ones keep that order.
    const missing = [second.ids.job1_before as string, second.ids.job1_after as string].sort();
    expect(rows[0]?.secondary).toBe(
      `The live version (${served?.ref}) put 3 owner photos up; no action_log row names 2 of those 3 photos (${missing.join(", ")}), so the ledger is unfinished (INV-1).`,
    );

    // The re-run, a day later, writes only the missing grant's row, dated when the version went live.
    world.now = new Date(world.now.getTime() + 24 * 3600 * 1000);
    expect(await photoLink([SLUG, "--approve", ...all, "--operator", OPERATOR])).toBe(0);
    const after = await world.review.siteActions.listBySlug(SLUG);
    expect(after).toHaveLength(2);
    const added = after.find((a) => a.consentGrantId === second.grantId);
    expect(added).toMatchObject({ payload: { siteRef: served?.ref, added: missing, removed: [] }, performedAt: served?.generation.finishedAt });
    expect(after.filter((a) => a.consentGrantId === first.grantId)).toHaveLength(1);
    expect((await store.readServedSite(SLUG, roots))?.ref).toBe(served?.ref);
    expect((await dashboard()).needsAttention.ownerLedger.rows).toEqual([]);
  }, SLOW);

  it("the promote that finishes an unlogged version while swapping in a new one leaves CF2 with nothing to list", async () => {
    const crew = await servedCrew();
    // The live version's ledger write is lost, then another photo is approved.
    world.state.actions = [];
    const second = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approvePhotos(SLUG, Object.values(second.ids), OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    expect((await dashboard()).needsAttention.ownerLedger.rows).toHaveLength(1);
    const v1 = (await store.readServedSite(SLUG, roots))?.ref;

    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps());
    expect(outcome).toMatchObject({ kind: "promoted" });
    const payloads = (await world.review.siteActions.listBySlug(SLUG)).map((a) => a.payload as { siteRef?: string; added?: string[] });
    expect(payloads.filter((p) => p.siteRef === v1)).toEqual([{ siteRef: v1, added: [crew], removed: [] }]);
    expect(payloads).toHaveLength(2);
    expect((await dashboard()).needsAttention.ownerLedger).toEqual({ modeled: true, rows: [], problem: null });
  }, SLOW);

  it("a row that names an older version does not finish the live one", async () => {
    await servedCrew();
    const served = await store.readServedSite(SLUG, roots);
    world.state.actions = (world.state.actions ?? []).map((a) => ({ ...a, payload: { ...(a.payload as object), siteRef: "an-older-version" } }));
    const rows = (await dashboard()).needsAttention.ownerLedger.rows;
    expect(rows.map((r) => r.secondary)).toEqual([expect.stringContaining(`(${served?.ref})`)]);
  }, SLOW);

  it("an action_log read that fails is named as a problem, never read as a finished ledger", async () => {
    await servedCrew();
    world.state.actions = [];
    const view = await collectDashboard(opsRoots, {
      backend: "files",
      stockLibrary: async () => ({ state: "files", providerLink: { label: "Pexels", url: "https://www.pexels.com" } }),
      uploads: async () => ({ state: "not_wired" }),
      siteActionsFor: () => Promise.reject(new Error("down")),
      ledger: () => null,
      now: () => world.now,
      env: {},
    });
    expect(view.needsAttention.ownerLedger.rows).toEqual([]);
    expect(view.needsAttention.ownerLedger.problem).toContain(`could not be read (${SLUG})`);
    expect(view.needsAttention.ownerLedger.problem).toContain("Nothing listed does not mean none.");
  }, SLOW);

  it("a served read that throws is named as a problem too", async () => {
    const view = await collectDashboard(opsRoots, {
      backend: "files",
      stockLibrary: async () => ({ state: "files", providerLink: { label: "Pexels", url: "https://www.pexels.com" } }),
      uploads: async () => ({ state: "not_wired" }),
      siteActionsFor: async () => [],
      ledger: () => null,
      servedSite: () => Promise.reject(new Error("SitePromoteNotWiredError")),
      now: () => world.now,
      env: {},
    });
    expect(view.needsAttention.ownerLedger.rows).toEqual([]);
    expect(view.needsAttention.ownerLedger.problem).toContain(`(${SLUG})`);
  }, SLOW);
});
