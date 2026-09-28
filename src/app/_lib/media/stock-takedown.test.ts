import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * INV-29 P3, the stock takedown, and the P3 notice ruling's SR1 to SR3, SR6
 * and SR7 (docs/03, INV-29, "Ruling 2026-09-28 (sprint jj)"). SR4 is
 * `stock-takedown-closure.test.ts`; SR5 is the composer, integrations'.
 *
 * Files backend, pinned before any store loads: the served site is a real
 * generation from the vandenberg fixtures with one approved library photo
 * placed by DRESS, and every re-dress below runs the real render, the real
 * gate and the real compare-and-set swap over it. After the generation any
 * model call fails the test that made it.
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

// A pass-through around the one gate a swap passes, with a switch that adds a
// blocker, so the qa_failed path runs over real bytes.
const gateSwitch = vi.hoisted(() => ({ block: false }));
vi.mock("@/app/_lib/sites/served-gate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/sites/served-gate")>();
  return {
    ...real,
    gateServedBytes: (input: import("@/app/_lib/sites/served-gate").ServedGateInput) => {
      const result = real.gateServedBytes(input);
      if (!gateSwitch.block) return result;
      const findings = [...result.qa.findings, { severity: "blocker" as const, rule: "test", where: "test", detail: "forced" }];
      return { passed: false, qa: { ...result.qa, passed: false, findings } };
    },
  };
});

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { stockLibraryPort } = await import("./stock-port");
const { approvedLibraryPhoto, memoryStockTables } = await import("./testing");
const { tenantsUsingStockPhotoForOps } = await import("@/app/_lib/ops/stock");
const { photoWorld } = await import("@/app/_lib/photos/testing");
const takedown = await import("./stock-takedown");
const { StockReviewError } = await import("./stock-store");
type LedgerRow = import("@/app/_lib/ops/customer-write").LedgerRow;
type StockRemovedNoticePayload = import("./stock-takedown").StockRemovedNoticePayload;
type RedressRunDeps = import("./stock-takedown").RedressRunDeps;
type MemoryStockTables = import("./testing").MemoryStockTables;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
const PHOTO_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const PHOTO_B = "6c1b8d2f-3e4a-4b6c-9d7e-8f9a0b1c2d3e";
const OPERATOR = "Brendan Operator";
const SITE_URL = `https://${SLUG}.customerready.app/?k=1.test.token`;
const NOW = new Date("2026-09-28T15:00:00.000Z");

let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;
let tables: MemoryStockTables;
let world: ReturnType<typeof photoWorld>;
let modelCalls: number;
let audit: { action: string; target: string; detail: Readonly<Record<string, unknown>>; at: string }[];
let sent: { to: string; payload: StockRemovedNoticePayload }[];
let states: Map<string, string>;

function providersWith(models: import("@/lib/providers/types").ModelProvider): void {
  setProviders({ models, places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
}

const stockPort = () => stockLibraryPort(tables, { env: { NODE_ENV: "production" } });

async function generate(slug: string, into = roots, port: ReturnType<typeof stockPort> | null = stockPort()): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  await store.saveProspect({ slug, facts, proof }, into);
  providersWith(fakeModelProvider(VANDENBERG));
  const outcome = await requestSite(slug, { roots: into, stockPort: port, timeoutMs: 20_000 });
  if (outcome.status !== "ready") throw new Error(`generation did not finish: ${outcome.status}`);
  providersWith({
    async structured() {
      modelCalls += 1;
      throw new Error("a model was called during a stock re-dress");
    },
  });
}

const sender = {
  async send(to: string, payload: StockRemovedNoticePayload) {
    sent.push({ to, payload });
    return { sent: true as const };
  },
};

function deps(over: { sender?: import("./stock-takedown").StockRemovedNoticeSender; sites?: Partial<import("@/app/_lib/photos/promote").PromoteSites> } = {}): RedressRunDeps {
  return {
    tables,
    redress: {
      stock: { stockMedia: tables.stockMedia },
      sites: {
        readServed: (slug) => store.readServedSite(slug, roots),
        promote: (slug, args) => store.promoteServedSite(slug, args, roots),
        recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
        ...over.sites,
      },
      prospect: (slug) => store.loadProspect(slug, roots),
      owner: { tables: world.tables, review: world.review },
      notice: {
        subscriptionState: async (slug) => states.get(slug) ?? "none",
        recipient: async (slug) => `owner@${slug}.test`,
        siteLink: async () => SITE_URL,
        sender: over.sender ?? sender,
      },
      now: () => NOW,
    },
    tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    audit: async (entry) => {
      audit.push({ ...entry, at: new Date(NOW.getTime() + audit.length).toISOString() });
      return true;
    },
    ledger: async (id) => audit.filter((r) => r.target === id).map((r): LedgerRow => ({ action: r.action, target: r.target, detail: r.detail, at: r.at })),
    now: () => NOW,
  };
}

const ledgerRows = (): LedgerRow[] => audit.map((r) => ({ action: r.action, target: r.target, detail: r.detail, at: r.at }));
const takedownA = (reason: unknown = "rights_request", d = deps()) => takedown.takedownStockPhoto({ stockPhotoId: PHOTO_A, operator: OPERATOR, reason }, d);
const rerunA = (d = deps(), reason?: string) => takedown.redressWithdrawnStockPhoto({ stockPhotoId: PHOTO_A, operator: OPERATOR, ...(reason ? { reason } : {}) }, d);
const mediaIdOf = async (slug: string, photo = PHOTO_A) => (await tables.stockMedia.listBySlug(slug)).find((m) => m.stockPhotoId === photo)!.id;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-takedown-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  tables = memoryStockTables();
  world = photoWorld();
  audit = [];
  sent = [];
  modelCalls = 0;
  gateSwitch.block = false;
  states = new Map([[SLUG, "active"]]);
  await approvedLibraryPhoto(tables, PHOTO_A);
  await generate(SLUG);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the served site carries the photo before the takedown", () => {
  it("DRESS placed library photo A as one band on the home page", async () => {
    const served = await store.readServedSite(SLUG, roots);
    const media = await mediaIdOf(SLUG);
    expect(served!.inputs!.stock.map((s) => s.mediaId)).toEqual([media]);
    expect(served!.pages["/"]).toContain(`/_media/${media}/`);
  });
});

describe("P3: withdraw, then re-dress in the same run", () => {
  it("removes the band through the swap, and the page is byte for byte the no-stock page (docs/05 section 12)", async () => {
    const before = await store.readServedSite(SLUG, roots);
    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants).toHaveLength(1);
    const [t] = report.tenants!;
    expect(t!.outcome.kind).toBe("promoted");

    const after = await store.readServedSite(SLUG, roots);
    expect(after!.ref).not.toBe(before!.ref);
    expect(after!.generation.channel).toBe("stock_redress");
    expect(after!.generation.costUsd).toBe(0);
    expect(JSON.stringify(after!.pages)).not.toContain("/_media/");

    // The same tenant generated with no stock library at all, in its own store.
    const bare = { prospectsRoot: join(dir, "bare-prospects"), sitesRoot: join(dir, "bare-sites") };
    await generate(SLUG, bare, null);
    const stockless = await store.readServedSite(SLUG, bare);
    expect(Object.keys(after!.pages).sort()).toEqual(Object.keys(stockless!.pages).sort());
    for (const path of Object.keys(stockless!.pages)) expect(after!.pages[path] === stockless!.pages[path], path).toBe(true);
    expect(modelCalls).toBe(0);
  });

  it("SR3: removal only; with another approved photo in the pack, nothing is added or swapped", async () => {
    await approvedLibraryPhoto(tables, PHOTO_B);
    const before = await store.readServedSite(SLUG, roots);
    await takedownA();
    const after = await store.readServedSite(SLUG, roots);
    const servedIds = new Set(before!.inputs!.stock.map((s) => s.mediaId));
    expect(after!.inputs!.stock.every((s) => servedIds.has(s.mediaId))).toBe(true);
    expect(after!.inputs!.stock).toEqual([]);
    expect(await tables.stockMedia.listBySlug(SLUG)).toHaveLength(1);
    expect(JSON.stringify(after!.pages)).not.toContain("/_media/");
  });

  it("SR1: the reason is recorded on the library row and on the act's ops_audit row, and the tenant copy is withdrawn", async () => {
    await takedownA("source_removed");
    const row = await tables.stockPhotos.getById(PHOTO_A);
    expect(row).toMatchObject({ status: "withdrawn", withdrawnBy: OPERATOR, withdrawnAt: NOW.toISOString(), withdrawReason: "source_removed" });
    expect((await tables.stockMedia.listBySlug(SLUG))[0]!.reviewStatus).toBe("withdrawn");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "stock.withdraw",
      target: PHOTO_A,
      detail: { reason: "source_removed", withdrawnAt: NOW.toISOString(), tenants: 1, redress: { [SLUG]: "promoted" }, notices: { [SLUG]: "sent" }, positions: { [SLUG]: "tr-home-faq" } },
    });
  });

  it("SR1: a missing, unknown or free-text reason refuses before anything is written", async () => {
    for (const reason of [undefined, "", "other", "Rights request", "rights_request ", "because the owner asked", 3]) {
      await expect(takedown.takedownStockPhoto({ stockPhotoId: PHOTO_A, operator: OPERATOR, reason }, deps()), String(reason)).rejects.toBeInstanceOf(StockReviewError);
    }
    expect((await tables.stockPhotos.getById(PHOTO_A))!.status).toBe("approved");
    expect(audit).toEqual([]);
    expect((await store.readServedSite(SLUG, roots))!.pages["/"]).toContain("/_media/");
  });

  it("SR2: a claimed tenant gets one notice, after the promote, with exactly the ruled payload", async () => {
    let promotedFirst = false;
    const d = deps({
      sites: {
        promote: async (slug, args) => {
          const r = await store.promoteServedSite(slug, args, roots);
          promotedFirst = sent.length === 0;
          return r;
        },
      },
    });
    const report = await takedownA("rights_request", d);
    if (report.kind !== "done") throw new Error(report.kind);
    expect(promotedFirst).toBe(true);
    expect(sent).toEqual([
      {
        to: `owner@${SLUG}.test`,
        payload: {
          tenantSlug: SLUG,
          stockPhotoId: PHOTO_A,
          positionId: "tr-home-faq",
          reason: "rights_request",
          withdrawnAt: NOW.toISOString(),
          businessName: "Vandenberg Roofing",
          siteUrl: SITE_URL,
          plan: true,
        },
      },
    ]);
    expect(Object.keys(sent[0]!.payload).sort()).toEqual(["businessName", "plan", "positionId", "reason", "siteUrl", "stockPhotoId", "tenantSlug", "withdrawnAt"]);
  });

  it("SR4: plan is true only for active, paused and past_due; claimed and canceled get the notice without it", async () => {
    expect(["active", "paused", "past_due", "claimed", "canceled", "none"].map(takedown.planFromState)).toEqual([true, true, true, false, false, false]);
    states.set(SLUG, "canceled");
    await takedownA();
    expect(sent.map((s) => s.payload.plan)).toEqual([false]);
  });

  it("SR2 and INV-10: an unclaimed prospect is re-dressed and gets nothing", async () => {
    states.set(SLUG, "none");
    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants![0]).toMatchObject({ outcome: { kind: "promoted" }, notice: "not_claimed" });
    expect(sent).toEqual([]);
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);
  });

  it("a tenant row with no served site is nothing_served, with no notice", async () => {
    const { placeStockPhoto } = await import("./stock-store");
    await placeStockPhoto("bravo-drains", PHOTO_A, { tables, env: { NODE_ENV: "production" } });
    states.set("bravo-drains", "active");
    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    const bravo = report.tenants!.find((t) => t.slug === "bravo-drains");
    expect(bravo).toMatchObject({ outcome: { kind: "nothing_served" }, notice: null });
    expect(sent.map((s) => s.payload.tenantSlug)).toEqual([SLUG]);
  });
});

describe("SR6 and SR7: an unsent notice or a failed re-dress stays visible until both succeed", () => {
  it("the unwired sender refuses notice_unapproved; the notice lists; a re-run with a sender sends once; a third run sends nothing", async () => {
    const first = await takedownA("broke_photo_rules", deps({ sender: takedown.stockRemovedNoticeNotWired }));
    if (first.kind !== "done") throw new Error(first.kind);
    expect(first.tenants![0]!.notice).toBe("unsent:notice_unapproved");
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([
      { stockPhotoId: PHOTO_A, slug: SLUG, kind: "notice", state: "unsent:notice_unapproved", at: audit[0]!.at },
    ]);

    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.reason).toBe("broke_photo_rules");
    expect(second.tenants[0]).toMatchObject({ outcome: { kind: "not_on_site" }, notice: "sent" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ positionId: "tr-home-faq", reason: "broke_photo_rules", businessName: "Vandenberg Roofing" });
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);

    const third = await rerunA();
    if (third.kind !== "done") throw new Error(third.kind);
    expect(third.tenants[0]!.notice).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("the real sender over integrations' builder: the shut gate records unsent:notice_unapproved, a builder throw records unsent:compose_refused, and both list", async () => {
    const { transactionalStockRemovedSender } = await import("./stock-takedown-wiring");
    const { fakeTransactionalEmailProvider } = await import("@/lib/providers/email");
    const outbox = join(dir, "outbox");
    const env = { NORTHLIGHT_REPLY_TO: "photos@customerready.test" };
    const real = transactionalStockRemovedSender({ env, email: () => fakeTransactionalEmailProvider({ env, outbox: { dir: outbox } }) });
    const first = await takedownA("rights_request", deps({ sender: real }));
    if (first.kind !== "done") throw new Error(first.kind);
    expect(first.tenants![0]).toMatchObject({ outcome: { kind: "promoted" }, notice: "unsent:notice_unapproved" });
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => [a.slug, a.kind, a.state])).toEqual([[SLUG, "notice", "unsent:notice_unapproved"]]);

    // The same sender, handed a link that is not a site link: the builder throws (SR5).
    const d = deps({ sender: real });
    const bad = { ...d, redress: { ...d.redress, notice: { ...d.redress.notice, siteLink: async () => `https://${SLUG}.customerready.app/u/upload-token` } } };
    const second = await rerunA(bad);
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]!.notice).toBe("unsent:compose_refused");
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => [a.slug, a.kind, a.state])).toEqual([[SLUG, "notice", "unsent:compose_refused"]]);
    expect(JSON.stringify(audit)).not.toContain("upload-token");
  });

  it("SR7: no recipient and no site link refuse by name before the sender; a throwing sender is failed:<Class>", async () => {
    const noAddress = deps();
    const d1 = { ...noAddress, redress: { ...noAddress.redress, notice: { ...noAddress.redress.notice, recipient: async () => null } } };
    const r1 = await takedownA("rights_request", d1);
    if (r1.kind !== "done") throw new Error(r1.kind);
    expect(r1.tenants![0]!.notice).toBe("unsent:no_recipient");
    expect(sent).toEqual([]);

    const throwing = { async send(): Promise<never> { throw Object.assign(new Error("smtp said owner@alpha-roofing.test"), { name: "SmtpError" }); } };
    const d2 = deps({ sender: throwing });
    const r2 = await rerunA(d2);
    if (r2.kind !== "done") throw new Error(r2.kind);
    expect(r2.tenants[0]!.notice).toBe("failed:SmtpError");
    expect(JSON.stringify(audit)).not.toContain("owner@");

    const d3 = { ...d2, redress: { ...d2.redress, notice: { ...d2.redress.notice, siteLink: async () => { throw new Error("no secret"); } } } };
    const r3 = await rerunA(d3);
    if (r3.kind !== "done") throw new Error(r3.kind);
    expect(r3.tenants[0]!.notice).toBe("unsent:no_site_link");
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => [a.kind, a.state])).toEqual([["notice", "unsent:no_site_link"]]);
  });

  it("changed facts refuse inputs_changed: the photo is withdrawn anyway, the served site is untouched, and it lists until a re-run succeeds", async () => {
    const before = await store.readServedSite(SLUG, roots);
    const record = await store.loadProspect(SLUG, roots);
    await store.saveProspect({ ...record!, facts: { ...record!.facts, displayName: "Vandenberg Roofing Co" } }, roots);

    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants![0]).toMatchObject({ outcome: { kind: "refused", reason: "inputs_changed" }, notice: null });
    expect((await tables.stockPhotos.getById(PHOTO_A))!.status).toBe("withdrawn");
    expect((await store.readServedSite(SLUG, roots))!.ref).toBe(before!.ref);
    expect(sent).toEqual([]);
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([
      { stockPhotoId: PHOTO_A, slug: SLUG, kind: "redress", state: "refused:inputs_changed", at: audit[0]!.at },
    ]);

    await store.saveProspect(record!, roots);
    const rerun = await rerunA();
    if (rerun.kind !== "done") throw new Error(rerun.kind);
    expect(rerun.tenants[0]).toMatchObject({ outcome: { kind: "promoted" }, notice: "sent" });
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);
  });

  it("a failed gate records the failure beside the site, leaves the served site, and lists qa_failed", async () => {
    const before = await store.readServedSite(SLUG, roots);
    gateSwitch.block = true;
    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants![0]!.outcome).toMatchObject({ kind: "qa_failed" });
    const after = await store.readServedSite(SLUG, roots);
    expect(after!.ref).toBe(before!.ref);
    expect(after!.pages).toEqual(before!.pages);
    expect(sent).toEqual([]);
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => a.state)).toEqual(["qa_failed"]);
  });

  it("a lost race is stale, and a throw is failed:<Class>; the audit row is still written and names neither message", async () => {
    const stale = await takedownA("rights_request", deps({ sites: { promote: async () => ({ outcome: "stale" as const }) } }));
    if (stale.kind !== "done") throw new Error(stale.kind);
    expect(stale.tenants![0]!.outcome.kind).toBe("stale");

    const thrown = await rerunA(deps({ sites: { readServed: async () => { throw Object.assign(new Error("select * from sites where slug='alpha-roofing'"), { name: "DbError", kind: "upstream" }); } } }));
    if (thrown.kind !== "done") throw new Error(thrown.kind);
    expect(thrown.tenants[0]!.outcome).toEqual({ kind: "failed", error: "DbError.upstream" });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain("select *");
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => a.state)).toEqual(["failed:DbError.upstream"]);
  });

  it("a takedown whose tenant flip throws is audited with the step, lists tenants_unknown, and the re-run finishes it", async () => {
    const d = deps();
    const broken = { ...d, tables: { ...tables, stockMedia: { ...tables.stockMedia, markWithdrawn: async () => { throw Object.assign(new Error("boom"), { name: "DbError" }); } } } };
    const report = await takedownA("rights_request", broken);
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.threw).toEqual({ step: "markTenantCopies", error: "DbError" });
    expect(report.tenants).toBeNull();
    expect(audit[0]!.detail).toMatchObject({ reason: "rights_request", markTenantCopies: "threw", error: "DbError" });
    expect(takedown.stockTakedownAttention(ledgerRows()).map((a) => [a.slug, a.state])).toEqual([[null, "tenants_unknown"]]);

    const rerun = await rerunA();
    if (rerun.kind !== "done") throw new Error(rerun.kind);
    expect(rerun.tenants[0]!.outcome.kind).toBe("promoted");
    expect((await tables.stockMedia.listBySlug(SLUG))[0]!.reviewStatus).toBe("withdrawn");
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);
  });
});

describe("F1 (docs/03 INV-29 P3 status): the notice is owed to every tenant whose served version drew the photo, and body.6 is checked", () => {
  /** A regeneration, as far as F1 can see it: a new served version with the given stock placement, swapped in. */
  async function regenerateWith(stock: (s: import("@/app/_lib/sites/inputs").StoredSiteInputs["stock"]) => import("@/app/_lib/sites/inputs").StoredSiteInputs["stock"]): Promise<void> {
    const { renderFromInputs } = await import("@/app/_lib/sites/render");
    const served = await store.readServedSite(SLUG, roots);
    const record = await store.loadProspect(SLUG, roots);
    const inputs = { ...served!.inputs!, stock: stock(served!.inputs!.stock) };
    const pages = renderFromInputs(inputs, { facts: record!.facts, ...(record!.proof ? { proof: record!.proof } : {}) });
    const r = await store.promoteServedSite(SLUG, { replaces: served!.ref, site: { pages, inputs, generation: { ...served!.generation, channel: "regenerate-test" } } }, roots);
    expect(r.outcome).toBe("promoted");
  }

  async function refusedFirst(): Promise<void> {
    const record = await store.loadProspect(SLUG, roots);
    await store.saveProspect({ ...record!, facts: { ...record!.facts, displayName: "Vandenberg Roofing Co" } }, roots);
    const first = await takedownA();
    if (first.kind !== "done") throw new Error(first.kind);
    expect(first.tenants![0]).toMatchObject({ outcome: { kind: "refused", reason: "inputs_changed" }, notice: null, owed: { positionId: "tr-home-faq" } });
    expect(audit[0]!.detail).toMatchObject({ positions: { [SLUG]: "tr-home-faq" } });
  }

  it("a refused re-dress, then a regeneration with no stock at the band, then a re-run sends once; a later run sends nothing", async () => {
    await refusedFirst();
    await regenerateWith(() => []);
    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]).toMatchObject({ outcome: { kind: "not_on_site" }, notice: "sent" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({ positionId: "tr-home-faq", businessName: "Vandenberg Roofing Co" });
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);
    await rerunA();
    expect(sent).toHaveLength(1);
  });

  it("the same with another photo refilling the band records unsent:position_refilled, sends nothing, and stays listed", async () => {
    await refusedFirst();
    await approvedLibraryPhoto(tables, PHOTO_B);
    const { placeStockPhoto } = await import("./stock-store");
    const { media } = await placeStockPhoto(SLUG, PHOTO_B, { tables, env: { NODE_ENV: "production" } });
    const a = await mediaIdOf(SLUG);
    await regenerateWith((stock) => stock.map((ref) => JSON.parse(JSON.stringify(ref).split(a).join(media.id)) as typeof ref));
    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]).toMatchObject({ outcome: { kind: "not_on_site" }, notice: "unsent:position_refilled" });
    expect(sent).toEqual([]);
    expect(takedown.stockTakedownAttention(ledgerRows()).map((r) => [r.slug, r.kind, r.state])).toEqual([[SLUG, "notice", "unsent:position_refilled"]]);
  });

  it("the retry after an earlier promote gets the same check: a band refilled since records position_refilled", async () => {
    const first = await takedownA("rights_request", deps({ sender: takedown.stockRemovedNoticeNotWired }));
    if (first.kind !== "done") throw new Error(first.kind);
    expect(first.tenants![0]!.notice).toBe("unsent:notice_unapproved");
    await approvedLibraryPhoto(tables, PHOTO_B);
    const { placeStockPhoto } = await import("./stock-store");
    const { media } = await placeStockPhoto(SLUG, PHOTO_B, { tables, env: { NODE_ENV: "production" } });
    // The promote left the band empty; a regeneration then placed B at the same position.
    expect((await store.readServedSite(SLUG, roots))!.inputs!.stock).toEqual([]);
    const refFor = (id: string) => ({
      source: "stock" as const,
      kind: "atmosphere" as const,
      mediaId: id,
      positionId: "tr-home-faq",
      width: 3000,
      height: 2000,
      alt: media.altText,
      credit: { photographerName: media.photographerName, pageUrl: media.providerPageUrl },
      variants: {
        avif: { 640: `/_media/${id}/640.avif`, 1280: `/_media/${id}/1280.avif`, 1920: `/_media/${id}/1920.avif` },
        webp: { 640: `/_media/${id}/640.webp`, 1280: `/_media/${id}/1280.webp`, 1920: `/_media/${id}/1920.webp` },
      },
    });
    await regenerateWith(() => [refFor(media.id) as never]);
    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]).toMatchObject({ outcome: { kind: "not_on_site" }, notice: "unsent:position_refilled" });
    expect(sent).toEqual([]);
  });

  it("a served version with no placement record is owed with no position; after the band is gone the notice records unsent:no_position and lists", async () => {
    const first = await takedownA("rights_request", deps({ sites: { readServed: async (slug) => {
      const served = await store.readServedSite(slug, roots);
      return served ? { ...served, inputs: null } : null;
    } } }));
    if (first.kind !== "done") throw new Error(first.kind);
    expect(first.tenants![0]).toMatchObject({ outcome: { kind: "refused", reason: "no_inputs" }, owed: { positionId: null } });
    expect(audit[0]!.detail).toMatchObject({ positions: { [SLUG]: "" } });
    await regenerateWith(() => []);
    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]).toMatchObject({ outcome: { kind: "not_on_site" }, notice: "unsent:no_position" });
    expect(sent).toEqual([]);
    expect(takedown.stockTakedownAttention(ledgerRows()).map((r) => [r.kind, r.state])).toEqual([["notice", "unsent:no_position"]]);
  });

  it("an unclaimed prospect owed from a refused run is settled not_claimed, even with a refilled band", async () => {
    await refusedFirst();
    states.set(SLUG, "none");
    await approvedLibraryPhoto(tables, PHOTO_B);
    const { placeStockPhoto } = await import("./stock-store");
    const { media } = await placeStockPhoto(SLUG, PHOTO_B, { tables, env: { NODE_ENV: "production" } });
    const a = await mediaIdOf(SLUG);
    await regenerateWith((stock) => stock.map((ref) => JSON.parse(JSON.stringify(ref).split(a).join(media.id)) as typeof ref));
    const second = await rerunA();
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.tenants[0]!.notice).toBe("not_claimed");
    expect(takedown.stockTakedownAttention(ledgerRows())).toEqual([]);
  });
});

describe("owner photos on the served site", () => {
  it("a served owner photo still approved rides along unchanged, checked live, with no owner change of its own", async () => {
    const { sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
    const { approvePhotos } = await import("@/app/_lib/photos/review");
    const { promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew!], OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const promoted = await promoteOwnerPhotos(SLUG, {
      tables: world.tables,
      review: world.review,
      bytes: world.bytes,
      sites: { readServed: (s) => store.readServedSite(s, roots), promote: (s, a) => store.promoteServedSite(s, a, roots), recordFailure: (s, f) => store.recordPromoteFailure(s, f, roots) },
      prospect: (s) => store.loadProspect(s, roots),
      recipient: async () => "owner@alpha-roofing.test",
      siteLink: async () => SITE_URL,
      email: { async send() {} },
      replyTo: "photos@northlight.test",
      now: () => world.now,
    });
    expect(promoted.kind).toBe("promoted");

    // Carried forward while the owner photo is still approved.
    const carried = await takedownA();
    if (carried.kind !== "done") throw new Error(carried.kind);
    expect(carried.tenants![0]!.outcome.kind).toBe("promoted");
    const after = await store.readServedSite(SLUG, roots);
    expect(Object.values(after!.inputs!.ownerPhotos).map((p) => p!.mediaId)).toEqual([ids.crew]);
    expect(after!.pages["/"]).toContain(`/_media/${ids.crew}/`);
    expect(after!.inputs!.ownerChange).toBeUndefined();
  });

  it("refuses owner_change_pending when a served owner photo was withdrawn and not yet taken down", async () => {
    const { sendOwnerPhotos } = await import("@/app/_lib/photos/testing");
    const { approvePhotos } = await import("@/app/_lib/photos/review");
    const { promoteOwnerPhotos } = await import("@/app/_lib/photos/promote");
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew!], OPERATOR, { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    await promoteOwnerPhotos(SLUG, {
      tables: world.tables,
      review: world.review,
      bytes: world.bytes,
      sites: { readServed: (s) => store.readServedSite(s, roots), promote: (s, a) => store.promoteServedSite(s, a, roots), recordFailure: (s, f) => store.recordPromoteFailure(s, f, roots) },
      prospect: (s) => store.loadProspect(s, roots),
      recipient: async () => "owner@alpha-roofing.test",
      siteLink: async () => SITE_URL,
      email: { async send() {} },
      replyTo: "photos@northlight.test",
      now: () => world.now,
    });
    await world.tables.ownerMedia.markWithdrawn(SLUG, ids.crew!, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    const before = await store.readServedSite(SLUG, roots);
    const report = await takedownA();
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants![0]!.outcome).toMatchObject({ kind: "refused", reason: "owner_change_pending" });
    expect((await store.readServedSite(SLUG, roots))!.ref).toBe(before!.ref);
  });
});

describe("the re-run's reason", () => {
  it("refuses a photo that is not withdrawn, takes the row's reason over --reason, and refuses a different one", async () => {
    expect((await rerunA()).kind).toBe("not_withdrawn");
    await takedownA("rights_request");
    expect(await rerunA(deps(), "source_removed")).toMatchObject({ kind: "reason_mismatch" });
    const same = await rerunA(deps(), "rights_request");
    expect(same).toMatchObject({ kind: "done", reason: "rights_request", reasonSource: "row" });
  });

  it("reads the recorded reason from the ledger when the row carries none, and needs --reason when neither does", async () => {
    // A withdrawal made before SR1: no reason on the row, none in the ledger.
    await tables.stockPhotos.withdraw(PHOTO_A, { withdrawnBy: OPERATOR, withdrawnAt: NOW.toISOString() });
    expect(await rerunA()).toMatchObject({ kind: "reason_unknown" });
    const given = await rerunA(deps(), "broke_photo_rules");
    expect(given).toMatchObject({ kind: "done", reason: "broke_photo_rules", reasonSource: "operator" });
    audit.push({ action: "stock.withdraw", target: PHOTO_A, detail: { reason: "source_removed" }, at: "2026-09-28T16:00:00.000Z" });
    expect(await rerunA()).toMatchObject({ kind: "done", reason: "source_removed", reasonSource: "recorded" });
  });
});
