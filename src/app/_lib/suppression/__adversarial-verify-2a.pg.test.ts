import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, startScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { appendSuppression } from "./files";
import { backfillSuppression, verifyBackfill } from "./backfill";
import { isSuppressed, SuppressionBackfillRequiredError } from "./postgres";

const config = requireScratchOrAnnounceSkip("adversarial 2a: INV-25 cutover guard");

describe.skipIf(!config)("ADVERSARIAL 2a: INV-25 cutover guard", () => {
  let stack: ScratchStack;
  let tmpRoot: string;

  beforeAll(async () => {
    stack = await startScratchStack(config!);
  }, 60_000);

  afterAll(async () => {
    await stack.stop();
    if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("throws naming the backfill script when the table is empty, answers after backfill, and missingIds exposes a superuser-deleted row", async () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "nl-adversarial-2a-"));
    const root = { suppressionRoot: tmpRoot };

    // 1. Seed one real event file on disk, table left empty.
    const event = appendSuppression({ email: "gap-test@example.com", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    const before = await stack.sql<{ count: string }>("select count(*)::int as count from outbound_suppressions");
    expect(Number(before[0]!.count)).toBe(0);

    // 2. isSuppressed must refuse, naming the backfill script.
    let threw: unknown = null;
    try {
      await isSuppressed(stack.db, "gap-test@example.com", root);
    } catch (err) {
      threw = err;
    }
    expect(threw).toBeInstanceOf(SuppressionBackfillRequiredError);
    expect(String((threw as Error).message)).toContain("scripts/backfill-suppression.ts");

    // 3. Backfill, then isSuppressed answers (does not throw).
    const counts = await backfillSuppression(stack.db, root);
    expect(counts.inserted).toBe(1);
    expect(counts.failed).toBe(0);
    const answer = await isSuppressed(stack.db, "gap-test@example.com", root);
    expect(answer).toBe(true);

    const verdictAfterBackfill = await verifyBackfill(stack.db, root);
    expect(verdictAfterBackfill.complete).toBe(true);
    expect(verdictAfterBackfill.missing).toBe(0);

    // 4. Delete the row directly as superuser, bypassing the 0006 trigger via
    // session_replication_role (only a superuser can do this; no app role can).
    await stack.sql(
      "select set_config('session_replication_role', 'replica', true); " +
        `delete from outbound_suppressions where id = '${event.id}'; ` +
        "select set_config('session_replication_role', 'origin', true)",
    );
    const after = await stack.sql<{ count: string }>("select count(*)::int as count from outbound_suppressions");
    expect(Number(after[0]!.count)).toBe(0);

    // 5. verifyBackfill (fresh, uncached) exposes the gap via missingIds.
    const verdictAfterDelete = await verifyBackfill(stack.db, root);
    expect(verdictAfterDelete.complete).toBe(false);
    expect(verdictAfterDelete.missing).toBe(1);
    expect(verdictAfterDelete.files).toBe(1);
  });
});
