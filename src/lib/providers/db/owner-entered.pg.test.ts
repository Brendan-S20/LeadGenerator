/**
 * Issue #227: the real `postgresDb().ownerEnteredFacts` on scratch Postgres
 * with every migration applied, through PostgREST, the way the live project
 * serves it. Proves the rows fit 0001's and 0021's `fact_attestations` as
 * they stand (no migration): provenance `typed`, no version, no group.
 * Skips loudly without a cluster.
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { OA, ownerEnteredContract, ownerRows } from "./owner-entered-contract";
import type { Db } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/owner-entered.pg.test.ts");

async function seed(db: Db, slugs: readonly string[]): Promise<void> {
  const orgId = (await db.organizations.getIdByName("The North")) as string;
  for (const slug of slugs) await db.tenants.insert({ orgId, slug });
}

describe.skipIf(!config)("owner-entered facts on scratch Postgres", () => {
  const stack = useScratchStack(config);

  ownerEnteredContract({ db: () => stack().db, seed });

  it("lands in fact_attestations as typed, unversioned rows naming the tenant, a digest and no value", async () => {
    const s = stack();
    await seed(s.db, [OA]);
    await s.db.ownerEnteredFacts.insert(OA, ownerRows(["street", "city"]));
    const stored = await s.sql(
      "select field, provenance, facts_version, confirmation_id, actor, length(confirmed_value_sha256)::int as len from fact_attestations order by field",
    );
    expect(stored).toEqual([
      { field: "city", provenance: "typed", facts_version: null, confirmation_id: null, actor: "acct_owner_a", len: 64 },
      { field: "street", provenance: "typed", facts_version: null, confirmation_id: null, actor: "acct_owner_a", len: 64 },
    ]);
  });
});
