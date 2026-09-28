import { describe, expect, it } from "vitest";
import { runStockCli, type StockCliDeps } from "./stock-cli";
import { StockStorageNotWiredError, stockTablesFrom } from "./stock-tables";
import { memoryBytesStore, memoryStockTables, pexelsDouble } from "./testing";
import { placeStockPhoto } from "./stock-store";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { fakeDb } from "@/lib/providers/db";
import type { TakedownWiring } from "./stock-takedown-wiring";
import type { StockTables } from "./stock-tables";

const KEY = "pexels-test-key-value-never-printed";

interface WiringLog {
  audit: { operatorId: string; action: string; target: string; detail: Readonly<Record<string, unknown>> }[];
  auditFails: boolean;
  readServedThrows: boolean;
}

/**
 * The takedown's wiring with no served site anywhere (every tenant is
 * `nothing_served`) unless `readServedThrows`, one live operator named
 * "Brendan Operator", and an in-memory ops_audit. The re-dress itself is
 * proven in `stock-takedown.test.ts`; this pins the CLI around it.
 */
function testWiring(log: WiringLog): (tables: StockTables) => TakedownWiring {
  return (tables) => ({
    redress: {
      stock: { stockMedia: tables.stockMedia },
      sites: {
        readServed: async () => {
          if (log.readServedThrows) throw Object.assign(new Error("secret sql"), { name: "DbError" });
          return null;
        },
        promote: async () => ({ outcome: "stale" as const }),
        recordFailure: async () => undefined,
      },
      prospect: async () => null,
      owner: { tables: null as never, review: null as never },
      notice: { subscriptionState: async () => "none", recipient: async () => null, siteLink: async () => "", sender: { send: async () => ({ sent: true as const }) } },
    },
    tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    operatorId: async (name) => (name === "Brendan Operator" ? "op-1" : null),
    audit: (operatorId) => async (entry) => {
      if (log.auditFails) return false;
      log.audit.push({ operatorId, ...entry });
      return true;
    },
    ledger: async (id) => log.audit.filter((a) => a.target === id).map((a, i) => ({ action: a.action, target: a.target, detail: a.detail, at: `2026-09-28T00:00:0${i}.000Z` })),
  });
}

function harness(overrides: Partial<StockCliDeps> = {}, wiring: WiringLog = { audit: [], auditFails: false, readServedThrows: false }) {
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
    takedown: testWiring(wiring),
    now: () => new Date("2026-09-25T15:00:00.000Z"),
    ...overrides,
  };
  const run = (argv: string[]) => runStockCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, deps);
  return { tables, bytes, searches, out, err, run, providerCalls: () => providerCalls, wiring };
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

  it("withdraw needs a reason code (SR1), lists the tenants using the photo with each re-dress outcome, audits, and works without PEXELS_API_KEY", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    await placeStockPhoto("bravo-heating", ids[0]!, { tables: h.tables, env: { NODE_ENV: "production" } });
    await placeStockPhoto("alpha-drains", ids[0]!, { tables: h.tables, env: { NODE_ENV: "production" } });
    const keyless = harness({ env: { NODE_ENV: "production" }, tables: () => h.tables });
    expect(await keyless.run(["withdraw", ids[0]!, "--operator", "Brendan Operator", "--reason", "rights_request"])).toBe(0);
    expect(keyless.out).toContain(`  withdrawn      ${ids[0]} (rights_request)`);
    expect(keyless.out).toContain("  tenants using  2");
    expect(keyless.out.some((l) => l.startsWith("    alpha-drains") && l.includes("nothing served"))).toBe(true);
    expect(keyless.out.some((l) => l.startsWith("    bravo-heating") && l.includes("nothing served"))).toBe(true);
    expect(keyless.out).toContain("  needs attention 0");
    expect(keyless.providerCalls()).toBe(0);
    expect(keyless.wiring.audit).toHaveLength(1);
    expect(keyless.wiring.audit[0]).toMatchObject({ operatorId: "op-1", action: "stock.withdraw", target: ids[0], detail: { reason: "rights_request", tenants: 2 } });
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("withdrawn");
  });

  it("SR1: withdraw without a reason, or with anything but the three codes, refuses, exit 2, writes nothing and never echoes the value", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    for (const extra of [[], ["--reason", "owner asked nicely"], ["--reason", "Rights_Request"], ["--reason", "other"], ["--reason"]]) {
      const run = harness({ tables: () => h.tables });
      expect(await run.run(["withdraw", ids[0]!, "--operator", "Brendan Operator", ...extra]), extra.join(" ")).toBe(2);
      expect(everything(run)).not.toContain("owner asked nicely");
      expect(everything(run)).not.toContain("Rights_Request");
      expect(run.wiring.audit).toEqual([]);
    }
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("approved");
  });

  it("--reason is refused on approve and reject", async () => {
    const { h, ids } = await fetched();
    expect(await h.run(["reject", ids[0]!, "--operator", "Brendan Operator", "--reason", "rights_request"])).toBe(2);
    expect(await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest", "--reason", "rights_request"])).toBe(2);
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("pending");
  });

  it("withdraw by a name that is no live ops operator refuses, exit 2, and writes nothing", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    const stranger = harness({ tables: () => h.tables });
    expect(await stranger.run(["withdraw", ids[0]!, "--operator", "Someone Else", "--reason", "rights_request"])).toBe(2);
    expect(stranger.err.join("\n")).toContain("npm run ops-account -- create");
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("approved");
  });

  it("a tenant whose re-dress fails exits 1, is marked NEEDS ATTENTION, and prints the class, never the message", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    await placeStockPhoto("alpha-drains", ids[0]!, { tables: h.tables, env: { NODE_ENV: "production" } });
    const failing = harness({ tables: () => h.tables }, { audit: [], auditFails: false, readServedThrows: true });
    expect(await failing.run(["withdraw", ids[0]!, "--operator", "Brendan Operator", "--reason", "source_removed"])).toBe(1);
    expect(failing.out.some((l) => l.includes("alpha-drains") && l.includes("failed:DbError") && l.includes("NEEDS ATTENTION"))).toBe(true);
    expect(failing.out).toContain("  needs attention 1");
    expect(everything(failing)).not.toContain("secret sql");
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("withdrawn");
  });

  it("an audit row that does not land leaves the withdrawal standing, exits 1 and says so", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    const noAudit = harness({ tables: () => h.tables }, { audit: [], auditFails: true, readServedThrows: false });
    expect(await noAudit.run(["withdraw", ids[0]!, "--operator", "Brendan Operator", "--reason", "broke_photo_rules"])).toBe(1);
    expect(noAudit.out.join("\n")).toContain("AUDIT ROW NOT WRITTEN");
    expect((await h.tables.stockPhotos.getById(ids[0]!))?.status).toBe("withdrawn");
  });

  it("redress: one id; refuses a photo not withdrawn; re-runs a withdrawn one with its recorded reason", async () => {
    const { h, ids } = await fetched();
    await h.run(["approve", ids[0]!, "--operator", "Brendan Operator", "--attest"]);
    const log: WiringLog = { audit: [], auditFails: false, readServedThrows: false };
    const run = harness({ tables: () => h.tables }, log);
    expect(await run.run(["redress", ids[0]!, ids[1]!, "--operator", "Brendan Operator"])).toBe(2);
    expect(await run.run(["redress", ids[0]!, "--operator", "Brendan Operator"])).toBe(1);
    expect(run.out.join("\n")).toContain("not_withdrawn");
    expect(await run.run(["withdraw", ids[0]!, "--operator", "Brendan Operator", "--reason", "source_removed"])).toBe(0);
    run.out.length = 0;
    expect(await run.run(["redress", ids[0]!, "--operator", "Brendan Operator"])).toBe(0);
    expect(run.out).toContain(`  re-dressed     ${ids[0]} (source_removed, from the record)`);
    expect(await run.run(["redress", ids[0]!, "--operator", "Brendan Operator", "--reason", "rights_request"])).toBe(2);
    expect(log.audit.map((a) => a.action)).toEqual(["stock.withdraw", "stock.redress"]);
  });

  it("with the db provider's stock tables (wave 2b), every verb reaches the library instead of the join point", async () => {
    const h = harness({ tables: () => stockTablesFrom(fakeDb()) });
    expect(await h.run(["reject", "00000000-0000-4000-8000-000000000000", "--operator", "Brendan Operator"])).toBe(1);
    expect(h.out).toContain("  not_found      00000000-0000-4000-8000-000000000000 (no such library row)");
    expect(h.err.join("\n")).not.toMatch(/NotWired/);
  });

  it("usage errors exit 2", async () => {
    for (const argv of [[], ["publish"], ["approve"], ["approve", "x", "--nope"], ["withdraw", "x", "--count", "2", "--operator", "A B"], ["redress"]]) {
      expect(await harness().run(argv), argv.join(" ")).toBe(2);
    }
  });
});
