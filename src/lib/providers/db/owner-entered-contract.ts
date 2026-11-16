/**
 * Issue #227: one behavioural contract for `ownerEnteredFacts`, run over the
 * fake (`owner-entered-fake.test.ts`) and the real adapter on scratch
 * Postgres (`owner-entered.pg.test.ts`). Not a test file.
 */

import { expect, it } from "vitest";
import { DbError } from "./errors";
import type { Db, OwnerEnteredFactInsert } from "./types";

export const OA = "owner-entered-a";
export const OB = "owner-entered-b";
const SHA = (c: string) => c.repeat(64);

export function ownerRows(fields: readonly OwnerEnteredFactInsert["field"][], over: Partial<OwnerEnteredFactInsert> = {}): OwnerEnteredFactInsert[] {
  return fields.map((field, i) => ({
    field,
    provenance: "typed" as const,
    suggestionShown: false as const,
    suggestionMatch: "no_suggestion_shown" as const,
    confirmedValueSha256: SHA(String(i + 1)),
    attestationWording: "By saving, you confirm this is your business street address as it appears on your license.",
    actor: "acct_owner_a",
    createdAt: "2026-11-16T16:00:00.000Z",
    ...over,
  }));
}

export function ownerEnteredContract(h: { db: () => Db; seed: (db: Db, slugs: readonly string[]) => Promise<void> }): void {
  it("writes a save's rows and reads them back in field order, never as a confirmation", async () => {
    const db = h.db();
    await h.seed(db, [OA, OB]);
    await db.ownerEnteredFacts.insert(OA, ownerRows(["postalCode", "street"]));
    const rows = await db.ownerEnteredFacts.listBySlug(OA);
    expect(rows.map((r) => r.field)).toEqual(["street", "postalCode"]);
    expect(rows[0]).toMatchObject({ provenance: "typed", suggestionShown: false, suggestionMatch: "no_suggestion_shown", actor: "acct_owner_a" });
    // The confirm step reads versioned rows only: an owner entry is not a confirmation.
    expect(await db.factAttestations.listBySlug(OA)).toEqual([]);
    // Tenant keyed.
    expect(await db.ownerEnteredFacts.listBySlug(OB)).toEqual([]);
    expect(await db.ownerEnteredFacts.listBySlug("nobody-here")).toEqual([]);
  });

  it("refuses a bad save before any write", async () => {
    const db = h.db();
    await h.seed(db, [OA]);
    const cases: [string, OwnerEnteredFactInsert[]][] = [
      ["empty", []],
      ["another field", ownerRows(["phone" as never])],
      ["another provenance", ownerRows(["street"], { provenance: "operator" as never })],
      ["a repeated field", ownerRows(["street", "street"])],
      ["no actor", ownerRows(["street"], { actor: " " })],
      ["two actors", [...ownerRows(["street"]), ...ownerRows(["city"], { actor: "acct_other" })]],
      ["not a digest", ownerRows(["street"], { confirmedValueSha256: "nope" })],
      ["an extra property", ownerRows(["street"]).map((r) => ({ ...r, value: "1 Main St" }) as never)],
    ];
    for (const [what, rows] of cases) {
      const error = await db.ownerEnteredFacts.insert(OA, rows).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error, what).toBeInstanceOf(DbError);
      expect((error as DbError).kind, what).toBe("invalid_request");
    }
    expect(await db.ownerEnteredFacts.listBySlug(OA)).toEqual([]);
  });

  it("an unknown slug is not_found", async () => {
    const db = h.db();
    const error = await db.ownerEnteredFacts.insert("nobody-here", ownerRows(["street"])).then(
      () => null,
      (e: unknown) => e,
    );
    expect((error as DbError).kind).toBe("not_found");
  });
}
