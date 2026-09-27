import { describe, expect, it } from "vitest";
import { runStockCli, type StockCliDeps } from "./stock-cli";
import { StockStorageNotWiredError, stockTablesFrom } from "./stock-tables";
import { memoryBytesStore, memoryStockTables, pexelsDouble } from "./testing";
import { placeStockPhoto } from "./stock-store";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { fakeDb } from "@/lib/providers/db";

const KEY = "pexels-test-key-value-never-printed";

function harness(overrides: Partial<StockCliDeps> = {}) {
  const tables = memoryStockTables();
  const bytes = memoryBytesStore();
  const searches: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  let providerCalls = 0;
  const deps: StockCliDeps = {
    env: { PEXELS_API_KEY: KEY, NODE_ENV: "production" },
    tables: () => tables,
    bytes: () => bytes,
    provider: () => {
      providerCalls += 1;
      return pexelsDouble({ searches });
    },
    tenantsUsing: tenantsUsingStockPhotoForOps,
    now: () => new Date("2026-09-25T15:00:00.000Z"),
    ...overrides,
  };
  const run = (argv: string[]) => runStockCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, deps);
  return { tables, bytes, searches, out, err, run, providerCalls: () => providerCalls };
}

const everything = (h: { out: string[]; err: string[] }) => [...h.out, ...h.err].join("\n");

describe("npm run stock -- fetch", () => {
  it("stores pending candidates and prints counts only", async () => {
    const h = harness();
    expect(await h.run(["fetch", "trades_emergency", "storm-clouds"])).toBe(0);
    expect(h.searches).toEqual(["storm clouds"]);
    expect(h.out).toContain("  stored pending 3");
    const text = everything(h);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("images.pexels.com");
    expect(text).not.toContain("storm clouds");
    expect(text).toContain("Photos provided by Pexels: https://www.pexels.com");
    expect((await h.tables.stockPhotos.listAll()).every((r) => r.status === "pending")).toBe(true);
  });

  it("without PEXELS_API_KEY refuses by name, before touching the store or the provider", async () => {
    let tablesCalled = false;
    const h = harness({
      env: { NODE_ENV: "production" },
      tables: () => {
        tablesCalled = true;
        return memoryStockTables();
      },
    });
    expect(await h.run(["fetch", "trades_emergency", "storm-clouds"])).toBe(3);
    expect(h.err.join("\n")).toContain("PexelsKeyMissing: PEXELS_API_KEY is not set");
    expect(tablesCalled).toBe(false);
    expect(h.providerCalls()).toBe(0);
  });

  it("refuses when storage is not wired, before any search is spent", async () => {
    const h = harness({
      bytes: () => {
        throw new StockStorageNotWiredError();
      },
    });
    expect(await h.run(["fetch", "trades_emergency", "storm-clouds"])).toBe(3);
    expect(h.err.join("\n")).toContain("StockStorageNotWiredError");
    expect(h.searches).toEqual([]);
  });

  it("refuses an unknown pack, an unlisted subject, a deferred subject and a query typed as the subject", async () => {
    for (const argv of [
      ["fetch", "roofing", "storm-clouds"],
      ["fetch", "trades_emergency", "copper-pipe"],
      ["fetch", "trades_emergency", "brushed-steel"],
      ["fetch", "trades_emergency", "storm clouds"],
      ["fetch", "trades_emergency", "storm-clouds", "detroit"],
    ]) {
      const h = harness();
      expect(await h.run(argv), argv.join(" ")).toBe(2);
      expect(h.searches).toEqual([]);
    }
  });

  it("validates --count and --page", async () => {
    for (const argv of [
      ["fetch", "trades_emergency", "storm-clouds", "--count", "0"],
      ["fetch", "trades_emergency", "storm-clouds", "--count", "16"],
      ["fetch", "trades_emergency", "storm-clouds", "--page", "x"],
      ["fetch", "trades_emergency", "storm-clouds", "--count"],
    ]) {
      expect(await harness().run(argv), argv.join(" ")).toBe(2);
    }
    const h = harness();
    expect(await h.run(["fetch", "trades_emergency", "storm-clouds", "--count", "1"])).toBe(0);
    expect(h.out).toContain("  stored pending 1");
  });
});

describe("npm run stock -- approve | reject | withdraw", () => {
  async function fetched() {
    const h = harness();
    await h.run(["fetch", "trades_emergency", "storm-clouds"]);
    const ids = (await h.tables.stockPhotos.listAll()).map((r) => r.id);
    h.out.length = 0;
    return { h, ids };
  }

  it("approve without --attest refuses, prints what it would attest, and writes nothing", async () => {
    const { h, ids } = await fetched();
    expect(await h.run(["approve", ids[0]!, "--operator", "Brendan Operator"])).toBe(2);
    expect(h.err.join("\n")).toContain("NOT APPROVED");
    expect(h.err.join("\n")).toContain("no identifiable person");
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("pending");
  });

  it("approve without an operator name refuses", async () => {
    const { h, ids } = await fetched();
    expect(await h.run(["approve", ids[0]!, "--attest"])).toBe(2);
    expect(await h.run(["approve", ids[0]!, "--attest", "--operator", "system"])).toBe(2);
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("pending");
  });

  it("approve with a name and --attest approves, and reports refusals per id", async () => {
    const { h, ids } = await fetched();
    expect(await h.run(["approve", ids[0]!, ids[1]!, "--operator", "Brendan Operator", "--attest"])).toBe(0);
    expect(h.out).toContain("  approved       2");
    h.out.length = 0;
    expect(await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"])).toBe(1);
    expect(h.out.join("\n")).toContain(`wrong_status   ${ids[0]} (is approved, needs pending)`);
  });

  it("reject refuses --attest and rejects pending rows", async () => {
    const { h, ids } = await fetched();
    expect(await h.run(["reject", ids[2]!, "--operator", "Brendan Operator", "--attest"])).toBe(2);
    expect(await h.run(["reject", ids[2]!, "--operator", "Brendan Operator"])).toBe(0);
    expect((await h.tables.stockPhotos.getById(ids[2]!))?.status).toBe("rejected");
    // The rejected row's bytes are deleted through the same store fetch wrote them to.
    expect(h.bytes.removals).toEqual([ids[2]]);
    expect(h.out).toContain(`  bytes removed  ${ids[2]} (7 objects)`);
  });

  it("a reject whose byte delete fails still lands, exits 1, names the error kind and the re-run; the re-run deletes and exits 0", async () => {
    const { h, ids } = await fetched();
    const down = harness({
      tables: () => h.tables,
      bytes: () => memoryBytesStore({ removeFails: Object.assign(new Error("secret body"), { name: "StorageError", kind: "upstream" }) }),
    });
    expect(await down.run(["reject", ids[1]!, "--operator", "Brendan Operator"])).toBe(1);
    expect((await h.tables.stockPhotos.getById(ids[1]!))?.status).toBe("rejected");
    expect(down.out).toContain("  rejected       1");
    expect(down.out).toContain(`  bytes KEPT     ${ids[1]} (StorageError.upstream)`);
    expect(everything(down)).toContain("run the same reject again");
    expect(everything(down)).not.toContain("secret body");

    const again = harness({ tables: () => h.tables });
    expect(await again.run(["reject", ids[1]!, "--operator", "Brendan Operator"])).toBe(0);
    expect(again.out).toContain(`  bytes removed  ${ids[1]} (7 objects)`);
    expect(again.bytes.removals).toEqual([ids[1]]);
  });

  it("a reject with no bucket configured still lands and reports the bytes kept", async () => {
    const { h, ids } = await fetched();
    const unwired = harness({
      tables: () => h.tables,
      bytes: () => {
        throw new StockStorageNotWiredError();
      },
    });
    expect(await unwired.run(["reject", ids[0]!, "--operator", "Brendan Operator"])).toBe(1);
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("rejected");
    expect(unwired.out).toContain(`  bytes KEPT     ${ids[0]} (StockStorageNotWiredError)`);
  });

  it("withdraw lists the tenants using the photo, and works without PEXELS_API_KEY", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    await placeStockPhoto("bravo-heating", ids[0]!, { tables: h.tables, env: { NODE_ENV: "production" } });
    await placeStockPhoto("alpha-drains", ids[0]!, { tables: h.tables, env: { NODE_ENV: "production" } });
    const keyless = harness({ env: { NODE_ENV: "production" }, tables: () => h.tables });
    expect(await keyless.run(["withdraw", ids[0]!, "--operator", "Brendan Operator"])).toBe(0);
    expect(keyless.out).toContain("  tenants using  2");
    expect(keyless.out).toContain("    alpha-drains");
    expect(keyless.out).toContain("    bravo-heating");
    expect(keyless.providerCalls()).toBe(0);
  });

  it("with the db provider's stock tables (wave 2b), every verb reaches the library instead of the join point", async () => {
    const h = harness({ tables: () => stockTablesFrom(fakeDb()) });
    expect(await h.run(["reject", "00000000-0000-4000-8000-000000000000", "--operator", "Brendan Operator"])).toBe(1);
    expect(h.out).toContain("  not_found      00000000-0000-4000-8000-000000000000 (no such library row)");
    expect(h.err.join("\n")).not.toMatch(/NotWired/);
  });

  it("usage errors exit 2", async () => {
    for (const argv of [[], ["publish"], ["approve"], ["approve", "x", "--nope"], ["withdraw", "x", "--count", "2", "--operator", "A B"]]) {
      expect(await harness().run(argv), argv.join(" ")).toBe(2);
    }
  });
});
