import { describe, expect, it } from "vitest";
import { fakeStockProvider } from "@/lib/providers/stock";
import { STOCK_SUBJECTS } from "@/lib/industry/stock-subjects";
import {
  StockReviewError,
  approveStockPhotos,
  fetchStockCandidates,
  operatorName,
  placeStockPhoto,
  rejectStockPhotos,
  withdrawStockPhotos,
} from "./stock-store";
import { StockRecordError } from "./stock-record";
import { libraryRowFor, memoryBytesStore, memoryStockTables, pexelsDouble, storeLibraryBytes } from "./testing";
import { fakeStockBytesStore } from "@/lib/providers/storage";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";

const NOW = () => new Date("2026-09-25T14:00:00.000Z");
const PROD_ENV = { NODE_ENV: "production" };

async function seeded(sizes?: { width: number; height: number }[]) {
  const tables = memoryStockTables();
  const bytes = memoryBytesStore();
  const searches: string[] = [];
  const outcome = await fetchStockCandidates(
    { pack: "trades_emergency", subjectId: "storm-clouds", count: 5 },
    { tables, bytes, provider: pexelsDouble({ ...(sizes ? { sizes } : {}), searches }), env: PROD_ENV },
  );
  return { tables, bytes, outcome, searches };
}

describe("fetch", () => {
  it("searches the subject's allowlisted query verbatim and stores candidates as pending, bytes before rows", async () => {
    const { tables, bytes, outcome, searches } = await seeded();
    expect(searches).toEqual(["storm clouds"]);
    expect(outcome).toMatchObject({ returned: 3, stored: 3, belowFloor: 0, alreadyOnFile: 0, failed: 0 });
    const rows = await tables.stockPhotos.listAll();
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending", "pending"]);
    expect(bytes.puts.map((p) => p.storagePath).sort()).toEqual(rows.map((r) => r.storagePath).sort());
    expect(bytes.puts.every((p) => p.credit.pageUrl.startsWith("https://www.pexels.com/"))).toBe(true);
    expect(outcome.providerLink?.url).toBe("https://www.pexels.com");
  });

  it("is idempotent: a second fetch downloads nothing new", async () => {
    const { tables, bytes } = await seeded();
    const again = await fetchStockCandidates(
      { pack: "trades_emergency", subjectId: "storm-clouds" },
      { tables, bytes, provider: pexelsDouble(), env: PROD_ENV },
    );
    expect(again).toMatchObject({ stored: 0, alreadyOnFile: 3 });
    expect(bytes.puts).toHaveLength(3);
  });

  it("skips sources under the floors without downloading them", async () => {
    const { outcome, bytes } = await seeded([
      { width: 1920, height: 1280 },
      { width: 3000, height: 2000 },
      { width: 3000, height: 3000 },
    ]);
    expect(outcome).toMatchObject({ returned: 3, stored: 1, belowFloor: 2 });
    expect(bytes.puts).toHaveLength(1);
  });

  it("stops at --count", async () => {
    const tables = memoryStockTables();
    const outcome = await fetchStockCandidates(
      { pack: "trades_emergency", subjectId: "storm-clouds", count: 2 },
      { tables, bytes: memoryBytesStore(), provider: pexelsDouble(), env: PROD_ENV },
    );
    expect(outcome.stored).toBe(2);
  });

  it("refuses before any search for a subject off the allowlist, deferred, or from another pack", async () => {
    for (const [pack, subjectId] of [
      ["trades_emergency", "copper-pipe"],
      ["trades_emergency", "brushed-steel"],
      ["trades_replacement", "storm-clouds"],
    ] as const) {
      const searches: string[] = [];
      await expect(
        fetchStockCandidates({ pack, subjectId }, { tables: memoryStockTables(), bytes: memoryBytesStore(), provider: pexelsDouble({ searches }), env: PROD_ENV }),
      ).rejects.toBeInstanceOf(StockRecordError);
      expect(searches).toEqual([]);
    }
  });

  it("every atmosphere subject on every pack reaches the provider as its exact allowlisted query", async () => {
    for (const [pack, list] of Object.entries(STOCK_SUBJECTS)) {
      for (const subject of list.subjects.filter((s) => s.eligibleKinds.includes("atmosphere"))) {
        const searches: string[] = [];
        await fetchStockCandidates(
          { pack: pack as keyof typeof STOCK_SUBJECTS, subjectId: subject.id, count: 1 },
          { tables: memoryStockTables(), bytes: memoryBytesStore(), provider: pexelsDouble({ searches }), env: PROD_ENV },
        );
        expect(searches).toEqual([subject.query]);
      }
    }
  });

  it("the fake adapter's candidates never persist outside a test environment", async () => {
    const tables = memoryStockTables();
    const bytes = memoryBytesStore();
    const outcome = await fetchStockCandidates(
      { pack: "trades_emergency", subjectId: "storm-clouds" },
      { tables, bytes, provider: fakeStockProvider(), env: PROD_ENV },
    );
    expect(outcome.stored).toBe(0);
    expect(outcome.failed).toBe(outcome.returned);
    expect(outcome.failureKinds.every((k) => k === "StockRecordError:fake_outside_tests")).toBe(true);
    expect(bytes.puts).toEqual([]);
    expect(await tables.stockPhotos.listAll()).toEqual([]);
  });

  it("under test, the fake may fill the in-memory table (and only there: Postgres refuses it by CHECK)", async () => {
    const tables = memoryStockTables();
    const outcome = await fetchStockCandidates(
      { pack: "trades_emergency", subjectId: "storm-clouds" },
      { tables, bytes: memoryBytesStore(), provider: fakeStockProvider(), env: { VITEST: "true" } },
    );
    expect(outcome.stored).toBe(3);
    expect((await tables.stockPhotos.listAll()).every((r) => r.provider === "fake" && r.status === "pending")).toBe(true);
  });
});

describe("approve (INV-29 S4: a named act carrying the bound 3 attestation, no auto path)", () => {
  it("requires a person's name and the literal attestation flag", async () => {
    const { tables } = await seeded();
    const [row] = await tables.stockPhotos.listAll();
    for (const bad of ["", " ", "x", "system", "auto", "Pipeline", "a\u0007b"]) {
      await expect(approveStockPhotos([row!.id], { operator: bad, attest: true }, { tables, now: NOW })).rejects.toBeInstanceOf(StockReviewError);
    }
    await expect(
      approveStockPhotos([row!.id], { operator: "Brendan Operator", attest: false as unknown as true }, { tables, now: NOW }),
    ).rejects.toBeInstanceOf(StockReviewError);
    expect((await tables.stockPhotos.getById(row!.id))?.status).toBe("pending");
  });

  it("records who, when and the attestation naming the pack's trades", async () => {
    const { tables } = await seeded();
    const [row] = await tables.stockPhotos.listAll();
    const results = await approveStockPhotos([row!.id], { operator: "  Brendan   Operator ", attest: true }, { tables, now: NOW });
    expect(results).toEqual([{ id: row!.id, outcome: "done" }]);
    const after = await tables.stockPhotos.getById(row!.id);
    expect(after).toMatchObject({ status: "approved", reviewedBy: "Brendan Operator", reviewedAt: "2026-09-25T14:00:00.000Z" });
    expect(after?.reviewAttestation).toContain("I, Brendan Operator,");
    expect(after?.reviewAttestation).toContain("Emergency HVAC");
  });

  it("refuses unknown ids, non-pending rows, and a row whose alt drifted from the subject template", async () => {
    const { tables } = await seeded();
    const [a, b, c] = await tables.stockPhotos.listAll();
    await approveStockPhotos([a!.id], { operator: "Brendan Operator", attest: true }, { tables, now: NOW });
    tables.photos.set(c!.id, { ...tables.photos.get(c!.id)!, altText: "Something else." });
    const results = await approveStockPhotos(
      ["nope", "00000000-0000-4000-8000-000000000000", a!.id, b!.id, c!.id],
      { operator: "Brendan Operator", attest: true },
      { tables, now: NOW },
    );
    expect(results.map((r) => r.outcome)).toEqual(["not_found", "not_found", "wrong_status", "done", "refused"]);
  });

  it("there is no fetch-to-approved path: every fetched row is pending until approve runs", async () => {
    const { tables } = await seeded();
    expect((await tables.stockPhotos.listApproved("trades_emergency", "atmosphere")).length).toBe(0);
  });
});

describe("reject and withdraw", () => {
  it("reject moves pending to rejected with who and when; approved rows are not rejectable", async () => {
    const { tables } = await seeded();
    const [a, b] = await tables.stockPhotos.listAll();
    await approveStockPhotos([b!.id], { operator: "Brendan Operator", attest: true }, { tables, now: NOW });
    const bytes = memoryBytesStore();
    const results = await rejectStockPhotos([a!.id, b!.id], { operator: "Brendan Operator" }, { tables, now: NOW, bytes });
    expect(results.map((r) => r.outcome)).toEqual(["done", "wrong_status"]);
    expect(await tables.stockPhotos.getById(a!.id)).toMatchObject({ status: "rejected", reviewedBy: "Brendan Operator", reviewAttestation: null });
    // Only the row that moved to rejected has its bytes deleted; the approved one is never asked.
    expect(bytes.removals).toEqual([a!.id]);
    expect(results[1]).not.toHaveProperty("bytes");
  });

  it("withdraw keeps the approval, flips every tenant copy, and lists the tenants (P3)", async () => {
    const { tables } = await seeded();
    const [a, b] = await tables.stockPhotos.listAll();
    await approveStockPhotos([a!.id, b!.id], { operator: "Brendan Operator", attest: true }, { tables, now: NOW });
    await placeStockPhoto("zeta-plumbing", a!.id, { tables, env: PROD_ENV });
    await placeStockPhoto("alpha-drains", a!.id, { tables, env: PROD_ENV });
    await placeStockPhoto("alpha-drains", b!.id, { tables, env: PROD_ENV });

    const results = await withdrawStockPhotos([a!.id], { operator: "Brendan Operator" }, {
      tables,
      now: NOW,
      tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    });
    expect(results).toEqual([{ id: a!.id, outcome: "done", tenants: ["alpha-drains", "zeta-plumbing"] }]);
    const after = await tables.stockPhotos.getById(a!.id);
    expect(after).toMatchObject({ status: "withdrawn", reviewedBy: "Brendan Operator", withdrawnBy: "Brendan Operator" });
    expect(after?.reviewAttestation).toContain("I, Brendan Operator,");
    const alpha = await tables.stockMedia.listBySlug("alpha-drains");
    expect(alpha.map((m) => [m.stockPhotoId, m.reviewStatus]).sort()).toEqual(
      [
        [a!.id, "withdrawn"],
        [b!.id, "approved"],
      ].sort(),
    );
    const again = await withdrawStockPhotos([a!.id], { operator: "Brendan Operator" }, { tables, now: NOW, tenantsUsing: async () => [] });
    expect(again[0]?.outcome).toBe("wrong_status");
  });
});

describe("place (the provenance-to-tenant-row mapping DRESS calls)", () => {
  it("refuses a pending row and copies an approved one whole, idempotently", async () => {
    const { tables } = await seeded();
    const [a] = await tables.stockPhotos.listAll();
    await expect(placeStockPhoto("alpha-drains", a!.id, { tables, env: PROD_ENV })).rejects.toBeInstanceOf(StockRecordError);
    await approveStockPhotos([a!.id], { operator: "Brendan Operator", attest: true }, { tables, now: NOW });
    const first = await placeStockPhoto("alpha-drains", a!.id, { tables, env: PROD_ENV });
    const second = await placeStockPhoto("alpha-drains", a!.id, { tables, env: PROD_ENV });
    expect(first.inserted).toBe(true);
    expect(second).toMatchObject({ inserted: false, media: { id: first.media.id } });
    expect(first.media).toMatchObject({
      license: "pexels",
      slot: "stock:atmosphere",
      stockPhotoId: a!.id,
      reviewStatus: "approved",
      reviewedBy: "Brendan Operator",
      attribution: `Photo by ${a!.photographerName} on Pexels`,
    });
  });

  it("operatorName normalizes whitespace and keeps the name", () => {
    expect(operatorName("  Ada   Lovelace ")).toBe("Ada Lovelace");
  });
});

// Each stored photo runs the real re-encode (a master and six variants, about
// 2 s alone), so these cases carry an explicit timeout for full-suite load.
describe("reject deletes the rejected row's stored bytes (ADR-0021 hygiene track)", { timeout: 30_000 }, () => {
  const REJ = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const KEEP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

  /** Two pending rows; the ones named in `stored` have a master and six variants in the provider's own fake bucket. */
  async function pendingWithBytes(stored: readonly string[] = [REJ, KEEP]) {
    const tables = memoryStockTables();
    const bytes = fakeStockBytesStore();
    for (const id of [REJ, KEEP]) {
      await tables.stockPhotos.insertPending(libraryRowFor(id));
      if (stored.includes(id)) await storeLibraryBytes(bytes, (await tables.stockPhotos.getById(id))!);
    }
    const under = (id: string) => [...bytes.objects.keys()].filter((p) => p.startsWith(`stock-photos/${id}/`));
    return { tables, bytes, under };
  }

  it("the master and all six variants of the rejected row go, and no other row's bytes are touched", async () => {
    const { tables, bytes, under } = await pendingWithBytes();
    expect(under(REJ)).toHaveLength(7);
    const results = await rejectStockPhotos([REJ], { operator: "Brendan Operator" }, { tables, now: NOW, bytes });
    expect(results).toEqual([{ id: REJ, outcome: "done", bytes: { removed: 7 } }]);
    expect(under(REJ)).toEqual([]);
    expect(under(KEEP)).toHaveLength(7);
    expect((await tables.stockPhotos.getById(REJ))?.status).toBe("rejected");
  });

  it("a failed delete never undoes the reject: the row stays rejected and the failure is its class and kind, never its message", async () => {
    const { tables, under } = await pendingWithBytes([REJ]);
    const failing = memoryBytesStore({ removeFails: Object.assign(new Error("bucket said no for owner@example.test"), { name: "StorageError", kind: "upstream" }) });
    const results = await rejectStockPhotos([REJ], { operator: "Brendan Operator" }, { tables, now: NOW, bytes: failing });
    expect(results).toEqual([{ id: REJ, outcome: "done", bytes: { failed: "StorageError.upstream" } }]);
    expect(JSON.stringify(results)).not.toContain("owner@example.test");
    expect(await tables.stockPhotos.getById(REJ)).toMatchObject({ status: "rejected", reviewedBy: "Brendan Operator" });
    expect(under(REJ)).toHaveLength(7);
  });

  it("a bytes store that cannot even be built fails only the delete", async () => {
    const { tables } = await pendingWithBytes([]);
    const unbuildable = {
      removeRejected: () => {
        throw Object.assign(new Error("SUPABASE_URL missing"), { name: "StorageError", kind: "not_configured" });
      },
    };
    const results = await rejectStockPhotos([REJ], { operator: "Brendan Operator" }, { tables, now: NOW, bytes: unbuildable });
    expect(results).toEqual([{ id: REJ, outcome: "done", bytes: { failed: "StorageError.not_configured" } }]);
    expect((await tables.stockPhotos.getById(REJ))?.status).toBe("rejected");
  });

  it("rejecting an already rejected row retries only the delete, records nothing on the row, and is safe to repeat", async () => {
    const { tables, bytes, under } = await pendingWithBytes([REJ]);
    const failing = memoryBytesStore({ removeFails: new Error("down") });
    await rejectStockPhotos([REJ], { operator: "Brendan Operator" }, { tables, now: NOW, bytes: failing });
    const before = await tables.stockPhotos.getById(REJ);

    const retry = await rejectStockPhotos([REJ], { operator: "Someone Else" }, { tables, now: () => new Date("2026-09-26T00:00:00.000Z"), bytes });
    expect(retry).toEqual([{ id: REJ, outcome: "wrong_status", detail: "is rejected, needs pending", bytes: { removed: 7 } }]);
    expect(under(REJ)).toEqual([]);
    expect(await tables.stockPhotos.getById(REJ)).toEqual(before);

    const again = await rejectStockPhotos([REJ], { operator: "Someone Else" }, { tables, now: NOW, bytes });
    expect(again[0]?.bytes).toEqual({ removed: 0 });
  });

  it("approve and withdraw never reach a delete", async () => {
    const { tables, bytes, under } = await pendingWithBytes([KEEP]);
    await approveStockPhotos([KEEP], { operator: "Brendan Operator", attest: true }, { tables, now: NOW });
    await withdrawStockPhotos([KEEP], { operator: "Brendan Operator" }, { tables, now: NOW, tenantsUsing: async () => [] });
    // A reject of the withdrawn row is wrong_status and asks the store for nothing.
    const results = await rejectStockPhotos([KEEP], { operator: "Brendan Operator" }, { tables, now: NOW, bytes });
    expect(results).toEqual([{ id: KEEP, outcome: "wrong_status", detail: "is withdrawn, needs pending" }]);
    expect(under(KEEP)).toHaveLength(7);
  });
});
