import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * Scratch Postgres for the INV-29 P3 takedown (sprint jj):
 *
 *   1. Migration 0020 (`stock_photos.withdraw_reason`, SR1) proven by
 *      attempt as the service role: a code outside the three refused, a code
 *      on a row that is not withdrawn refused, a code written with the
 *      withdrawal kept, no rewrite after, and the reversal plus re-apply.
 *   2. The takedown end to end through the real adapter, PostgREST and
 *      0013's `promote_site`: a generation that placed a library photo, the
 *      withdraw, the re-dress swap to a version with no band, the old version
 *      superseded, the tenant copy withdrawn. Skips loudly without a cluster.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("media/stock-takedown.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0020_stock_withdraw_reason.sql"), "utf8");
const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const PHOTO = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const SLUG = "takedown-roofing";

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

/** Takes a thunk, not a promise, so the call is awaited where it is made (store-await.test.ts). */
async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

describe.skipIf(!config)("scratch Postgres: the stock takedown", () => {
  const stack = useScratchStack(config);

  async function approved(): Promise<void> {
    const { stockTablesFrom } = await import("./stock-tables");
    const { approvedLibraryPhoto } = await import("./testing");
    await approvedLibraryPhoto(stockTablesFrom(stack().db), PHOTO);
  }

  it("0020: only the three codes, only on a withdrawn row, written with the withdrawal and never after; reverses and re-applies", async () => {
    const s = stack();
    await approved();
    const where = `where id = '${PHOTO}'`;
    // On an approved row 0011's guard answers first (no approved to approved move).
    expect(await rejects(() => s.sqlAs("service_role", `update stock_photos set withdraw_reason = 'rights_request' ${where};`))).toContain("not a permitted move");
    // A move the guard permits (pending to rejected) still cannot carry a code.
    const { stockTablesFrom } = await import("./stock-tables");
    const { libraryRowFor } = await import("./testing");
    const PENDING = "7d2c9e3a-4f5b-4c7d-8e9f-0a1b2c3d4e5f";
    await stockTablesFrom(s.db).stockPhotos.insertPending(libraryRowFor(PENDING));
    const rejectWithCode = `update stock_photos set status = 'rejected', reviewed_at = now(), reviewed_by = 'Brendan Operator', withdraw_reason = 'rights_request' where id = '${PENDING}';`;
    expect(await rejects(() => s.sqlAs("service_role", rejectWithCode))).toContain("stock_photos_withdraw_reason_state");
    const withdraw = (code: string) =>
      `update stock_photos set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = 'Brendan Operator', withdraw_reason = '${code}' ${where};`;
    expect(await rejects(() => s.sqlAs("service_role", withdraw("because the owner asked")))).toContain("stock_photos_withdraw_reason_code");
    expect(await rejects(() => s.sqlAs("service_role", withdraw("Rights_Request")))).toContain("stock_photos_withdraw_reason_code");
    await s.sqlAs("service_role", withdraw("rights_request"));
    expect(await s.sql(`select status, withdraw_reason from stock_photos ${where}`)).toEqual([{ status: "withdrawn", withdraw_reason: "rights_request" }]);
    expect(await rejects(() => s.sqlAs("service_role", `update stock_photos set withdraw_reason = 'source_removed' ${where};`))).toContain("not a permitted move");

    await s.sqlAs("postgres", reverseSql());
    expect(await s.sql(`select count(*)::int as n from information_schema.columns where table_name = 'stock_photos' and column_name = 'withdraw_reason'`)).toEqual([{ n: 0 }]);
    await s.sqlAs("postgres", MIGRATION);
    expect(await s.sql(`select count(*)::int as n from information_schema.columns where table_name = 'stock_photos' and column_name = 'withdraw_reason'`)).toEqual([{ n: 1 }]);
  });

  it("withdraw and re-dress through promote_site: the band is gone, the old version superseded, the tenant copy withdrawn", async () => {
    const s = stack();
    const { saveProspect, readServedSite } = await import("@/app/_lib/sites/store");
    const { requestSite } = await import("@/app/_lib/sites/generate");
    const { stockLibraryPort } = await import("./stock-port");
    const { stockTablesFrom } = await import("./stock-tables");
    const { takedownStockPhoto } = await import("./stock-takedown");
    const { takedownWiring } = await import("./stock-takedown-wiring");

    await approved();
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
    const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), "proof.json");
    await saveProspect({ slug: SLUG, facts, proof });
    setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const tables = stockTablesFrom(s.db);
    const generated = await requestSite(SLUG, { stockPort: stockLibraryPort(tables, { env: { NODE_ENV: "production" } }), timeoutMs: 30_000 });
    if (generated.status !== "ready") throw new Error(generated.status);
    const before = await readServedSite(SLUG);
    const [media] = await tables.stockMedia.listBySlug(SLUG);
    expect(before!.pages["/"]).toContain(`/_media/${media!.id}/`);

    const wiring = takedownWiring(tables, "postgres");
    const audit: unknown[] = [];
    const report = await takedownStockPhoto(
      { stockPhotoId: PHOTO, operator: "Brendan Operator", reason: "source_removed" },
      { tables, redress: wiring.redress, tenantsUsing: wiring.tenantsUsing, audit: async (e) => (audit.push(e), true) },
    );
    if (report.kind !== "done") throw new Error(report.kind);
    expect(report.tenants).toEqual([{ slug: SLUG, outcome: expect.objectContaining({ kind: "promoted" }), notice: "not_claimed", owed: { positionId: "tr-home-faq" } }]);

    const after = await readServedSite(SLUG);
    expect(after!.ref).not.toBe(before!.ref);
    expect(after!.generation.channel).toBe("stock_redress");
    expect(JSON.stringify(after!.pages)).not.toContain("/_media/");
    expect(after!.inputs!.stock).toEqual([]);
    const rows = await s.sql<{ status: string; channel: string }>(
      `select s.status, s.channel from sites s join tenants t on t.id = s.tenant_id where t.slug = '${SLUG}' order by s.version`,
    );
    expect(rows.map((r) => r.status)).toEqual(["superseded", "ready"]);
    expect((await tables.stockMedia.listBySlug(SLUG))[0]!.reviewStatus).toBe("withdrawn");
    expect((await tables.stockPhotos.getById(PHOTO))!.status).toBe("withdrawn");
    expect(audit).toHaveLength(1);
  }, 60_000);
});
