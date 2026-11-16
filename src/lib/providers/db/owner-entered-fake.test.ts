/**
 * Issue #227: `ownerEnteredFacts` on the fake, the shared contract plus the
 * app's own guarded store over it end to end.
 */

import { describe, expect, it } from "vitest";
import { guardedOwnerEnteredStore, postgresOwnerEnteredStore } from "@/app/_lib/sites/owner-entered-facts";
import { fakeDb, FAKE_NORTH_ORG_ID } from "./fake";
import { OA, ownerEnteredContract, ownerRows } from "./owner-entered-contract";
import type { Db } from "./types";

async function seed(db: Db, slugs: readonly string[]): Promise<void> {
  for (const slug of slugs) await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
}

describe("owner-entered facts on the fake", () => {
  ownerEnteredContract({ db: () => fakeDb(), seed });

  it("the app's store picks the table up off Db by name, and the rows count as fact_attestations", async () => {
    const db = fakeDb();
    await seed(db, [OA]);
    const store = postgresOwnerEnteredStore(db);
    expect(store).not.toBeNull();
    await guardedOwnerEnteredStore(store!).insert(OA, ownerRows(["street"]));
    expect((await store!.listBySlug(OA)).map((r) => r.field)).toEqual(["street"]);
    expect(db.counts().factAttestations).toBe(1);
  });

  it("fails closed when the provider has no table", () => {
    expect(postgresOwnerEnteredStore({})).toBeNull();
  });
});
