import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import * as files from "./files";
import { runBackfillCli } from "./backfill-cli";
import { SuppressionBackfillRequiredError, SuppressionCountBelowFloorError } from "./postgres";
import { appendSuppression, isSuppressed, suppressionReasonsForMany, type SuppressionStoreRoot } from "./store";
import { seedSuppressionFloor } from "./testing";

// Scratch Postgres: outbound_suppressions (0006) through the real adapter,
// the backfill script's logic against the real table, and the append-only
// triggers. See src/app/_lib/testing/scratch-postgres.ts. Skips loudly
// without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("suppression/suppression.pg.test.ts");

describe.skipIf(!config)("scratch Postgres: outbound_suppressions, the backfill, INV-25's order (0006)", () => {
  const stack = useScratchStack(config);
  let dir: string;
  let root: SuppressionStoreRoot;
  let out: string[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "northlight-suppression-scratch-"));
    root = { suppressionRoot: join(dir, "suppression") };
    out = [];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const cli = (argv: string[] = []) =>
    runBackfillCli(argv, { out: (l) => out.push(l), err: (l) => out.push(l) }, { db: () => stack().db, root, displayRoot: "data/suppression" });

  it("appends and answers through the table, normalized", async () => {
    await seedSuppressionFloor(stack().db);
    await appendSuppression({ email: " Owner@Example.COM ", reason: "unsubscribe", source: "one_click" }, root);
    expect(await isSuppressed("owner@example.com", root)).toBe(true);
    expect(await isSuppressed("other@example.com", root)).toBe(false);
    expect(
      await stack().sql(`select normalized_email, reason, source from outbound_suppressions where source <> 'test_floor_seed'`),
    ).toEqual([{ normalized_email: "owner@example.com", reason: "unsubscribe", source: "one_click" }]);
  });

  it("the count floor through the real adapter's count(): 0 and 1 refuse, 2 answers (ruling 2026-09-24)", async () => {
    await expect(isSuppressed("one@example.com", root)).rejects.toThrow(SuppressionCountBelowFloorError);
    await appendSuppression({ email: "one@example.com", reason: "unsubscribe", source: "one_click" }, root);
    await expect(isSuppressed("one@example.com", root)).rejects.toThrow(SuppressionCountBelowFloorError);
    await appendSuppression({ email: "two@example.com", reason: "unsubscribe", source: "one_click" }, root);
    expect(await isSuppressed("one@example.com", root)).toBe(true);
    expect(await isSuppressed("three@example.com", root)).toBe(false);
  });

  it("refuses reads before the backfill, then copies every file by id, idempotently, and answers", async () => {
    for (const email of ["one@example.com", "two@example.com", "Two@Example.com"]) {
      files.appendSuppression({ email, reason: "unsubscribe", source: "unsubscribe_page" }, root);
    }
    await expect(isSuppressed("one@example.com", root)).rejects.toThrow(SuppressionBackfillRequiredError);

    expect(await cli(["--verify"])).toBe(1);
    expect(await cli()).toBe(0);
    expect(out.join("\n")).toContain("inserted       3");
    out = [];
    // The re-run the cutover calls for: nothing new, still complete. An
    // ignore-duplicates insert never becomes an UPDATE, so 0006's trigger
    // never fires here.
    expect(await cli()).toBe(0);
    expect(out.join("\n")).toContain("already there  3");

    const fileIds = ["one@example.com", "two@example.com"].flatMap((e) => files.readSuppressionEvents(e, root).map((ev) => ev.id)).sort();
    const rows = await stack().sql<{ id: string; occurred_at: string }>(`select id, occurred_at from outbound_suppressions order by id`);
    expect(rows.map((r) => r.id)).toEqual(fileIds);

    expect(await isSuppressed("ONE@example.com", root)).toBe(true);
    expect(await isSuppressed("two@example.com", root)).toBe(true);
    expect(await isSuppressed("three@example.com", root)).toBe(false);
  });

  it("the table stays append only for the service role: update, delete and truncate are refused", async () => {
    await seedSuppressionFloor(stack().db);
    await appendSuppression({ email: "owner@example.com", reason: "unsubscribe", source: "one_click" }, root);
    await expect(stack().sqlAs("service_role", `update outbound_suppressions set reason = 'operator';`)).rejects.toThrow();
    await expect(stack().sqlAs("service_role", `delete from outbound_suppressions;`)).rejects.toThrow();
    await expect(stack().sqlAs("service_role", `truncate outbound_suppressions;`)).rejects.toThrow();
    // Even the owner is refused by the triggers.
    await expect(stack().sqlAs("postgres", `delete from outbound_suppressions;`)).rejects.toThrow(/append-only/);
    expect(await isSuppressed("owner@example.com", root)).toBe(true);
  });
  it("reads the reasons for a page of addresses at once, across chunks, only for the ones asked about (#65)", async () => {
    await seedSuppressionFloor(stack().db);
    await appendSuppression({ email: "Ann@Example.com", reason: "unsubscribe", source: "one_click" }, root);
    await appendSuppression({ email: "ann@example.com", reason: "complaint", source: "complaint_intake" }, root);
    await appendSuppression({ email: "far@example.com", reason: "hard_bounce", source: "hard_bounce_intake" }, root);
    await appendSuppression({ email: "unasked@example.com", reason: "complaint", source: "complaint_intake" }, root);
    // 250 addresses is three `in` chunks; the suppressed ones sit in different chunks.
    const asked = [" ANN@example.com ", ...Array.from({ length: 248 }, (_, i) => `c${i}@example.com`), "far@example.com"];
    const got = await suppressionReasonsForMany(asked, root);
    expect([...got.keys()].sort()).toEqual(["ann@example.com", "far@example.com"]);
    expect([...got.get("ann@example.com")!].sort()).toEqual(["complaint", "unsubscribe"]);
    expect(got.get("far@example.com")).toEqual(["hard_bounce"]);
    expect(got.has("unasked@example.com")).toBe(false);
  });
});
