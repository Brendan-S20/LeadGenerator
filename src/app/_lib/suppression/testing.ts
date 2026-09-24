import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/providers/db/types";
import { SUPPRESSION_COUNT_FLOOR } from "./postgres";

/**
 * Test support for postgres-mode suppression suites. Not a test file.
 *
 * Postgres-mode `isSuppressed` refuses while the table holds fewer rows than
 * `SUPPRESSION_COUNT_FLOOR` (ruling 2026-09-24, INV-25), so a suite that wants
 * the address check itself, on an otherwise empty fake or scratch table,
 * first brings the table up to the floor. The rows are appends like any other
 * (the table has no other write) at reserved `.invalid` addresses, which no
 * test mails and no real address can equal. Nothing outside tests calls this;
 * the live table reached its floor through real opt-outs.
 */
export async function seedSuppressionFloor(db: Db): Promise<void> {
  for (let i = 1; i <= SUPPRESSION_COUNT_FLOOR; i += 1) {
    await db.suppressions.insert({
      id: randomUUID(),
      normalizedEmail: `floor-seed-${i}@northlight-test.invalid`,
      reason: "operator",
      source: "test_floor_seed",
      occurredAt: new Date().toISOString(),
    });
  }
}
