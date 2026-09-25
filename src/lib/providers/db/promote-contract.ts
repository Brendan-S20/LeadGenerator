/**
 * One behavioural contract for the site promote (`sites.getServed`,
 * `sites.promote`, `sites.recordPromoteFailure`; migration 0013), run
 * against both implementations: `promote-fake.test.ts` over `fakeDb`, and
 * `promote.pg.test.ts` over the real `postgresDb` on scratch Postgres with
 * 0013 applied. A case that passes on one and fails on the other is a parity
 * bug in the fake or an adapter bug. Test support only: nothing in the app
 * imports this file.
 */

import { expect, it } from "vitest";
import { DbError } from "./errors";
import { PROMOTE_FAILURE_CHANNEL, type Db, type GenerationOutput } from "./types";

export interface PromoteContractSetup {
  /** A fresh, empty database for one case. */
  db(): Db | Promise<Db>;
  /** Makes these tenants exist. */
  seed(db: Db, slugs: readonly string[]): Promise<void>;
}

const A = "alpha-roofing";
const B = "bravo-heating";

function output(marker: string, overrides: Partial<GenerationOutput> = {}): GenerationOutput {
  return {
    planJson: { schema: 1, pagePaths: ["/", "/about"], marker, nested: { b: 2, a: 1 } },
    channel: "fixture-replay",
    costUsd: 0,
    ms: 12.4,
    startedAt: "2026-09-25T12:00:00.000Z",
    finishedAt: "2026-09-25T12:00:00.012Z",
    qaReport: { passed: true, findings: [], marker },
    pages: [
      { path: "/", title: "Home", sections: { path: "/", marker }, renderedHtml: `<html>${marker} home</html>` },
      { path: "/about", title: "About", meta: { description: "d" }, sections: { path: "/about" }, renderedHtml: `<html>${marker} about</html>` },
    ],
    ...overrides,
  };
}

async function refusal(run: () => Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

async function statuses(db: Db, slug: string): Promise<string> {
  const served = await db.sites.getReady(slug);
  const latest = await db.sites.getLatest(slug);
  return `${served?.version ?? "-"}/${latest?.version ?? "-"}:${latest?.status ?? "-"}`;
}

export function promoteContract(setup: PromoteContractSetup): void {
  async function fresh() {
    const db = await setup.db();
    await setup.seed(db, [A, B]);
    return db;
  }

  async function served(db: Db, slug = A, marker = "v1") {
    const { site } = await db.sites.insertGeneration(slug, output(marker));
    return site;
  }

  it("getServed is the ready row with its pages and plan_json, null when nothing is served", async () => {
    const db = await fresh();
    expect(await db.sites.getServed(A)).toBeNull();
    expect(await db.sites.getServed("nobody-here")).toBeNull();
    const v1 = await served(db);
    const row = await db.sites.getServed(A);
    expect(row).toMatchObject({ id: v1.id, slug: A, version: 1, status: "ready" });
    expect(row!.planJson).toEqual(output("v1").planJson);
    expect(row!.pages.map((p) => [p.path, p.renderedHtml])).toEqual([
      ["/", "<html>v1 home</html>"],
      ["/about", "<html>v1 about</html>"],
    ]);
    expect(row!.pages[0]!.sections).toEqual({ path: "/", marker: "v1" });
    const { planJson: _plan, ...rest } = row!;
    expect(rest).toEqual(await db.sites.getReady(A));
    expect(await db.sites.getServed(B)).toBeNull();
  });

  it("promote swaps the served row for a new ready version with its pages, and the old one is superseded", async () => {
    const db = await fresh();
    const v1 = await served(db);
    const result = await db.sites.promote(A, { replaces: v1.id, output: output("v2") });
    expect(result.outcome).toBe("promoted");
    const site = (result as { site: { id: string } }).site;
    expect(site).toMatchObject({ slug: A, version: 2, status: "ready", channel: "fixture-replay", ms: 12, costUsd: 0 });
    const now = await db.sites.getServed(A);
    expect(now!.id).toBe(site.id);
    expect(now!.planJson).toEqual(output("v2").planJson);
    expect(now!.pages.map((p) => p.renderedHtml)).toEqual(["<html>v2 home</html>", "<html>v2 about</html>"]);
    expect(now!.pages[1]!.meta).toEqual({ description: "d" });
    expect((await db.sites.getReady(A))!.id).toBe(site.id);
    expect(await statuses(db, A)).toBe("2/2:ready");
    // The replaced row can never be replaced again.
    const again = await db.sites.promote(A, { replaces: v1.id, output: output("v3") });
    expect(again.outcome).toBe("stale");
    expect(again.outcome === "stale" && again.served?.id).toBe(site.id);
    expect(await statuses(db, A)).toBe("2/2:ready");
    // Another tenant is untouched.
    expect(await db.sites.getServed(B)).toBeNull();
  });

  it("stale leaves everything as it was: a superseded replaces, another tenant's row, a non-uuid, nothing served", async () => {
    const db = await fresh();
    const v1 = await served(db);
    const b1 = await served(db, B, "b1");
    const before = await statuses(db, A);

    const cases = [b1.id, "not-a-uuid", "00000000-0000-4000-8000-000000000000"];
    for (const replaces of cases) {
      const result = await db.sites.promote(A, { replaces, output: output("never") });
      expect(result.outcome, replaces).toBe("stale");
      expect((result as { served: { id: string } | null }).served?.id, replaces).toBe(v1.id);
    }
    expect(await statuses(db, A)).toBe(before);
    expect((await db.sites.getServed(B))!.id).toBe(b1.id);

    await db.sites.promote(A, { replaces: v1.id, output: output("v2") });
    expect((await db.sites.promote(A, { replaces: v1.id, output: output("v3") })).outcome).toBe("stale");

    await setup.seed(db, ["charlie-drains"]);
    expect(await db.sites.promote("charlie-drains", { replaces: v1.id, output: output("x") })).toEqual({ outcome: "stale", served: null });
    expect(await db.sites.getLatest("charlie-drains")).toBeNull();
  });

  it("an unknown slug is not_found; a payload 0013 refuses is invalid_request (22023) and changes nothing", async () => {
    const db = await fresh();
    const v1 = await served(db);
    await refusal(() => db.sites.promote("nobody-here", { replaces: v1.id, output: output("x") }), "not_found");
    const bad: Partial<GenerationOutput>[] = [
      { pages: [] },
      { pages: [{ path: "about", title: "About", sections: {}, renderedHtml: "<html></html>" }] },
      { pages: [{ path: "/", title: "Home", sections: {}, renderedHtml: "" }] },
      { pages: [{ path: "/", title: "Home", sections: null, renderedHtml: "<html></html>" }] },
      {
        pages: [
          { path: "/", title: "Home", sections: {}, renderedHtml: "<html>a</html>" },
          { path: "/", title: "Again", sections: {}, renderedHtml: "<html>b</html>" },
        ],
      },
      { qaReport: null },
      { planJson: [] },
      { channel: "" },
      { costUsd: -1 },
      { startedAt: "yesterday" },
    ];
    for (const overrides of bad) {
      const error = await refusal(() => db.sites.promote(A, { replaces: v1.id, output: output("bad", overrides) }), "invalid_request");
      expect(error.code, JSON.stringify(overrides)).toBe("22023");
    }
    expect(await statuses(db, A)).toBe("1/1:ready");
  });

  it("racing promotes on one served row: exactly one lands, the rest are stale, and a reader never sees the tenant unserved", async () => {
    const db = await fresh();
    const v1 = await served(db);
    let polling = true;
    let reads = 0;
    let unserved = 0;
    const poller = (async () => {
      while (polling) {
        reads += 1;
        if ((await db.sites.getReady(A)) === null) unserved += 1;
        await new Promise((r) => setTimeout(r, 0));
      }
    })();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => db.sites.promote(A, { replaces: v1.id, output: output(`race-${i}`) })));
    polling = false;
    await poller;
    expect(results.filter((r) => r.outcome === "promoted")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "stale")).toHaveLength(7);
    const winner = results.find((r) => r.outcome === "promoted") as { site: { id: string } };
    expect((await db.sites.getServed(A))!.id).toBe(winner.site.id);
    expect(reads).toBeGreaterThan(0);
    expect(unserved).toBe(0);
  });

  it("recordPromoteFailure writes a marked row that is never served, never the tenant's failure and never generating", async () => {
    const db = await fresh();
    const v1 = await served(db);
    await db.sites.recordPromoteFailure(A, {
      error: "promote: the QA gate failed",
      at: "2026-09-25T13:00:00.000Z",
      qaReport: { findings: [{ rule: "owner_image" }], mediaIds: ["m1"] },
    });
    expect((await db.sites.getServed(A))!.id).toBe(v1.id);
    expect(await db.sites.getLatestFailure(A)).toBeNull();
    const latest = await db.sites.getLatest(A);
    expect(latest).toMatchObject({
      version: 2,
      status: "superseded",
      channel: PROMOTE_FAILURE_CHANNEL,
      lastError: "promote: the QA gate failed",
      finishedAt: "2026-09-25T13:00:00.000Z",
      qaReport: { findings: [{ rule: "owner_image" }], mediaIds: ["m1"] },
    });
    const [ops] = (await db.tenants.listForOps()).filter((t) => t.slug === A);
    expect(ops).toMatchObject({ generation: "ready", latestFailure: null });
    // The next promote still builds on what is served, at the next version.
    const next = await db.sites.promote(A, { replaces: v1.id, output: output("v3") });
    expect(next.outcome === "promoted" && next.site.version).toBe(3);
    await refusal(() => db.sites.recordPromoteFailure("nobody-here", { error: "e", at: "2026-09-25T13:00:00.000Z" }), "not_found");
  });
}
