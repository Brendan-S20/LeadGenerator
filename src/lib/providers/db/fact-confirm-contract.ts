/**
 * One behavioural contract for `factAttestations` and `factCorrections`
 * (migration 0021, L10-kk2), run against both implementations:
 * `fact-confirm-fake.test.ts` over `fakeDb`, and `fact-confirm.pg.test.ts`
 * over the real `postgresDb` on scratch Postgres with 0021 applied. A case
 * that passes on one and fails on the other is a parity bug in the fake or an
 * adapter bug. Test support only: nothing in the app imports this file.
 *
 * The verified_source cases need 0023 on the scratch cluster.
 */

import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { DbError } from "./errors";
import { FACT_CONFIRM_FIELDS, FACT_CORRECTION_VERIFIED_SOURCES, type Db, type FactAttestationInsert, type FactCorrectionInsert, type FactCorrectionResolveAct } from "./types";

export interface FactConfirmContractSetup {
  /** A fresh, empty database for one case. */
  db(): Db | Promise<Db>;
  /** Makes these tenants exist. */
  seed(db: Db, slugs: readonly string[]): Promise<void>;
}

export const A = "alpha-roofing";
export const B = "bravo-heating";
export const V1 = "a".repeat(64);
export const V2 = "b".repeat(64);
const WORDING = "I checked every fact above and it is true.";

async function refusal(run: () => Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

/** One confirmation's rows over `fields`, a digest per field that differs by field. */
export function confirmation(
  fields: readonly (typeof FACT_CONFIRM_FIELDS)[number][] = ["displayName", "phone", "hours", "services"],
  over: Partial<FactAttestationInsert> = {},
): FactAttestationInsert[] {
  const confirmationId = over.confirmationId ?? randomUUID();
  return fields.map((field) => ({
    confirmationId,
    factsVersion: V1,
    field,
    provenance: "operator" as const,
    suggestionShown: false as const,
    suggestionMatch: "no_suggestion_shown" as const,
    confirmedValueSha256: (FACT_CONFIRM_FIELDS.indexOf(field) % 16).toString(16).repeat(64),
    attestationWording: WORDING,
    actor: "acct_owner_a",
    createdAt: "2026-09-29T12:00:00.000Z",
    ...over,
  }));
}

export function report(over: Partial<FactCorrectionInsert> = {}): FactCorrectionInsert {
  return { factsVersion: V1, fields: ["phone"], note: "That is our old number.", reportedBy: "acct_owner_a", reportedAt: "2026-09-29T15:00:00.000Z", ...over };
}

const ACT: FactCorrectionResolveAct = { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" };

export function factConfirmContract(setup: FactConfirmContractSetup): void {
  async function ready(slugs: readonly string[] = [A, B]): Promise<Db> {
    const db = await setup.db();
    await setup.seed(db, slugs);
    return db;
  }

  // ---------------------------------------------------------- attestations

  it("a confirmation lands whole and reads back as written, in display order, with an id per row", async () => {
    const db = await ready();
    // Written out of display order on purpose.
    const rows = confirmation(["services", "displayName", "hours", "phone"]);
    await db.factAttestations.insertConfirmation(A, rows);
    const stored = await db.factAttestations.listBySlug(A);
    expect(stored.map((r) => r.field)).toEqual(["displayName", "phone", "hours", "services"]);
    for (const row of stored) {
      const { id, ...rest } = row;
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect(rest).toEqual(rows.find((r) => r.field === row.field));
    }
    expect(new Set(stored.map((r) => r.id)).size).toBe(rows.length);
  });

  it("every one of 0021's fields is confirmable in one act", async () => {
    const db = await ready();
    await db.factAttestations.insertConfirmation(A, confirmation(FACT_CONFIRM_FIELDS));
    expect((await db.factAttestations.listBySlug(A)).map((r) => r.field)).toEqual([...FACT_CONFIRM_FIELDS]);
  });

  it("confirmations list oldest first, and a time is normalized to toISOString form", async () => {
    const db = await ready();
    const later = confirmation(["phone"], { createdAt: "2026-09-29T13:00:00Z", factsVersion: V2 });
    const earlier = confirmation(["phone", "email"], { createdAt: "2026-09-29T12:00:00.000+00:00" });
    await db.factAttestations.insertConfirmation(A, later);
    await db.factAttestations.insertConfirmation(A, earlier);
    const stored = await db.factAttestations.listBySlug(A);
    expect(stored.map((r) => [r.factsVersion, r.field, r.createdAt])).toEqual([
      [V1, "phone", "2026-09-29T12:00:00.000Z"],
      [V1, "email", "2026-09-29T12:00:00.000Z"],
      [V2, "phone", "2026-09-29T13:00:00.000Z"],
    ]);
  });

  it("tenant isolation: one tenant's confirmation is invisible to another, and an unknown slug lists nothing", async () => {
    const db = await ready();
    await db.factAttestations.insertConfirmation(A, confirmation(["phone", "email"]));
    await db.factAttestations.insertConfirmation(B, confirmation(["hours"], { actor: "acct_owner_b" }));
    expect((await db.factAttestations.listBySlug(A)).map((r) => r.field)).toEqual(["phone", "email"]);
    expect((await db.factAttestations.listBySlug(B)).map((r) => [r.field, r.actor])).toEqual([["hours", "acct_owner_b"]]);
    expect(await db.factAttestations.listBySlug("charlie-drains")).toEqual([]);
  });

  it("an unknown tenant is not_found and writes nothing", async () => {
    const db = await ready();
    await refusal(() => db.factAttestations.insertConfirmation("charlie-drains", confirmation()), "not_found");
    expect(await db.factAttestations.listBySlug(A)).toEqual([]);
  });

  it("refuses, before anything is written, every confirmation that is not one act over distinct 0021 fields", async () => {
    const db = await ready();
    const rows = confirmation(["phone", "email"]);
    const cases: Array<[string, FactAttestationInsert[]]> = [
      ["empty", []],
      ["two versions", [rows[0]!, { ...rows[1]!, factsVersion: V2 }]],
      ["two groups", [rows[0]!, { ...rows[1]!, confirmationId: randomUUID() }]],
      ["two actors", [rows[0]!, { ...rows[1]!, actor: "acct_other" }]],
      ["two times", [rows[0]!, { ...rows[1]!, createdAt: "2026-09-29T12:00:01.000Z" }]],
      ["two wordings", [rows[0]!, { ...rows[1]!, attestationWording: "Something else." }]],
      ["a field twice", [rows[0]!, { ...rows[1]!, field: "phone" }]],
      ["not a field", [{ ...rows[0]!, field: "rating" as never }]],
      ["tenantId is not a fact", [{ ...rows[0]!, field: "tenantId" as never }]],
      ["another provenance", [{ ...rows[0]!, provenance: "typed" as never }]],
      ["a suggestion shown", [{ ...rows[0]!, suggestionShown: true as never }]],
      ["a bad digest", [{ ...rows[0]!, confirmedValueSha256: "abc" }]],
      ["an uppercase digest", [{ ...rows[0]!, confirmedValueSha256: "A".repeat(64) }]],
      ["a bad version", rows.map((r) => ({ ...r, factsVersion: "v1" }))],
      ["an uppercase group id", rows.map((r) => ({ ...r, confirmationId: r.confirmationId.toUpperCase() }))],
      ["blank wording", rows.map((r) => ({ ...r, attestationWording: "  " }))],
      ["a NUL in the wording", rows.map((r) => ({ ...r, attestationWording: "ok\u0000" }))],
      ["no actor", rows.map((r) => ({ ...r, actor: "" }))],
      ["not a time", rows.map((r) => ({ ...r, createdAt: "yesterday" }))],
      // The value itself is never stored: an extra property is refused, not dropped.
      ["a value riding along", [{ ...rows[0]!, value: "(555) 010-0100" } as FactAttestationInsert]],
    ];
    for (const [what, input] of cases) {
      const error = await refusal(() => db.factAttestations.insertConfirmation(A, input), "invalid_request");
      expect(error.message, what).not.toContain("555");
    }
    expect(await db.factAttestations.listBySlug(A)).toEqual([]);
  });

  // ----------------------------------------------------------- corrections

  it("a report lands open and reads back as written", async () => {
    const db = await ready();
    const input = report({ fields: ["phone", "hours"] });
    const row = await db.factCorrections.insert(A, input);
    expect(row).toEqual({ ...input, id: row.id, resolvedAt: null, resolvedBy: null, resolution: null });
    expect(await db.factCorrections.listBySlug(A)).toEqual([row]);
  });

  it("a report may name no field if the note says something, or say nothing if it names one", async () => {
    const db = await ready();
    const noteOnly = await db.factCorrections.insert(A, report({ fields: [], note: "The hours changed in March." }));
    const fieldOnly = await db.factCorrections.insert(A, report({ fields: ["licenses"], note: "", reportedAt: "2026-09-29T15:00:01.000Z" }));
    expect((await db.factCorrections.listBySlug(A)).map((r) => r.id)).toEqual([noteOnly.id, fieldOnly.id]);
  });

  it("the note cap counts characters as Postgres does: 1000 two-unit characters fit, 1001 do not", async () => {
    const db = await ready();
    const wide = "\u{1F3E0}".repeat(1000);
    expect((await db.factCorrections.insert(A, report({ note: wide }))).note).toBe(wide);
    await refusal(() => db.factCorrections.insert(A, report({ note: wide + "x" })), "invalid_request");
    expect(await db.factCorrections.listBySlug(A)).toHaveLength(1);
  });

  it("refuses, before anything is written, a report 0021 would refuse", async () => {
    const db = await ready();
    const cases: Array<[string, FactCorrectionInsert]> = [
      ["says nothing", report({ fields: [], note: "" })],
      ["says only spaces", report({ fields: [], note: "   " })],
      ["not a fact", report({ fields: ["rating" as never] })],
      ["a fact twice", report({ fields: ["phone", "phone"] })],
      ["over the cap", report({ note: "x".repeat(1001) })],
      ["a NUL", report({ note: "a\u0000b" })],
      ["a bad version", report({ factsVersion: "v1" })],
      ["no reporter", report({ reportedBy: " " })],
      ["not a time", report({ reportedAt: "soon" })],
      ["an extra property", { ...report(), resolvedBy: "someone" } as FactCorrectionInsert],
    ];
    for (const [what, input] of cases) {
      const error = await refusal(() => db.factCorrections.insert(A, input), "invalid_request");
      expect(error.message, what).not.toContain("old number");
    }
    await refusal(() => db.factCorrections.insert("charlie-drains", report()), "not_found");
    expect(await db.factCorrections.listBySlug(A)).toEqual([]);
  });

  it("resolves once: the act is recorded whole, what the owner said is kept, and a different second act is a conflict", async () => {
    const db = await ready();
    const open = await db.factCorrections.insert(A, report({ fields: ["phone", "hours"] }));
    const resolved = await db.factCorrections.resolve(A, open.id, ACT);
    expect(resolved).toEqual({ ...open, ...ACT });
    expect(await db.factCorrections.listBySlug(A)).toEqual([resolved]);
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolution: "no_change_needed" }), "conflict");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolvedBy: "Someone Else" }), "conflict");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolvedAt: "2026-09-29T16:00:00.001Z" }), "conflict");
    expect(await db.factCorrections.listBySlug(A)).toEqual([resolved]);
  });

  it("the same act replayed (a retried request whose first attempt landed) returns the stored row", async () => {
    const db = await ready();
    const open = await db.factCorrections.insert(A, report());
    const first = await db.factCorrections.resolve(A, open.id, ACT);
    expect(await db.factCorrections.resolve(A, open.id, { ...ACT, resolvedAt: "2026-09-29T16:00:00Z" })).toEqual(first);
  });

  // ------------------------------------------------- 0023, verified_source
  //
  // 0023 records a source only on a report that names practiceArea
  // (`fact_corrections_source_for_area`, compliance kk28), and practiceArea
  // joins FACT_CONFIRM_FIELDS only at the release flip. Until then no report
  // the provider admits can hold a source, so the recording cases skip, and
  // what runs today is the refusal. platform's verified-source.pg.test.ts
  // proves recording at the SQL level meanwhile.

  const AREA_REPORTABLE = (FACT_CONFIRM_FIELDS as readonly string[]).includes("practiceArea");
  const AREA_SKIP = "(skipped until the release flip adds practiceArea to FACT_CONFIRM_FIELDS)";
  const areaReport = (over: Partial<FactCorrectionInsert> = {}) => report({ fields: ["practiceArea" as never], ...over });

  it("a source on a report that does not name practiceArea is invalid_request before any write, open or resolved, and nothing changes", async () => {
    const db = await ready();
    const open = await db.factCorrections.insert(A, report({ fields: ["description", "phone"] }));
    for (const source of FACT_CORRECTION_VERIFIED_SOURCES) {
      await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, verifiedSource: source }), "invalid_request");
    }
    expect(await db.factCorrections.listBySlug(A)).toEqual([open]);

    const resolved = await db.factCorrections.resolve(A, open.id, ACT);
    expect("verifiedSource" in resolved).toBe(false);
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, verifiedSource: "LARA" }), "invalid_request");
    expect(await db.factCorrections.listBySlug(A)).toEqual([resolved]);
  });

  it("a source outside 0023's list is invalid_request before any write, and the report stays open", async () => {
    const db = await ready();
    const open = await db.factCorrections.insert(A, report());
    for (const source of ["own Website", " LARA", "the owner's note", "", "https://example.com"]) {
      await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, verifiedSource: source as never }), "invalid_request");
    }
    expect(await db.factCorrections.listBySlug(A)).toEqual([open]);
  });

  it("a source on an unknown id is not_found, not a field refusal", async () => {
    const db = await ready();
    await refusal(() => db.factCorrections.resolve(A, randomUUID(), { ...ACT, verifiedSource: "LARA" }), "not_found");
  });

  it.skipIf(!AREA_REPORTABLE)(`a practice-area report resolved with a source records it, reads it back on resolve and list, and every source on the list is accepted ${AREA_SKIP}`, async () => {
    const db = await ready();
    for (const [i, source] of FACT_CORRECTION_VERIFIED_SOURCES.entries()) {
      const open = await db.factCorrections.insert(A, areaReport({ reportedAt: `2026-09-29T15:00:0${i}.000Z` }));
      const act: FactCorrectionResolveAct = { ...ACT, verifiedSource: source };
      const resolved = await db.factCorrections.resolve(A, open.id, act);
      expect(resolved).toEqual({ ...open, ...act });
      // The same act replayed returns the stored row.
      expect(await db.factCorrections.resolve(A, open.id, { ...act, resolvedAt: "2026-09-29T16:00:00Z" })).toEqual(resolved);
    }
    expect((await db.factCorrections.listBySlug(A)).map((r) => r.verifiedSource)).toEqual([...FACT_CORRECTION_VERIFIED_SOURCES]);
  });

  it.skipIf(!AREA_REPORTABLE)(`a source is set only by the resolving act: offered to a practice-area report already resolved, it is a conflict and changes nothing ${AREA_SKIP}`, async () => {
    const db = await ready();
    const plain = await db.factCorrections.insert(A, areaReport());
    const resolvedPlain = await db.factCorrections.resolve(A, plain.id, ACT);
    await refusal(() => db.factCorrections.resolve(A, plain.id, { ...ACT, verifiedSource: "LARA" }), "conflict");
    const sourced = await db.factCorrections.insert(A, areaReport({ reportedAt: "2026-09-29T15:00:01.000Z" }));
    const resolvedSourced = await db.factCorrections.resolve(A, sourced.id, { ...ACT, verifiedSource: "own website" });
    await refusal(() => db.factCorrections.resolve(A, sourced.id, { ...ACT, verifiedSource: "LARA" }), "conflict");
    await refusal(() => db.factCorrections.resolve(A, sourced.id, ACT), "conflict");
    expect(await db.factCorrections.listBySlug(A)).toEqual([resolvedPlain, resolvedSourced]);
  });

  it("tenant isolation: another tenant's report is invisible, and resolving it through the wrong slug is not_found and changes nothing", async () => {
    const db = await ready();
    const onA = await db.factCorrections.insert(A, report());
    expect(await db.factCorrections.listBySlug(B)).toEqual([]);
    await refusal(() => db.factCorrections.resolve(B, onA.id, ACT), "not_found");
    expect(await db.factCorrections.listBySlug(A)).toEqual([onA]);
  });

  it("an unknown id, a malformed id and an unknown slug are all not_found; a bad act is invalid_request", async () => {
    const db = await ready();
    const open = await db.factCorrections.insert(A, report());
    await refusal(() => db.factCorrections.resolve(A, randomUUID(), ACT), "not_found");
    await refusal(() => db.factCorrections.resolve(A, "not-a-uuid", ACT), "not_found");
    await refusal(() => db.factCorrections.resolve(A, open.id.toUpperCase(), ACT), "not_found");
    await refusal(() => db.factCorrections.resolve("charlie-drains", open.id, ACT), "not_found");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolvedBy: " " }), "invalid_request");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolution: "fixed_it" as never }), "invalid_request");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, resolvedAt: "later" }), "invalid_request");
    await refusal(() => db.factCorrections.resolve(A, open.id, { ...ACT, note: "edited" } as FactCorrectionResolveAct), "invalid_request");
    expect(await db.factCorrections.listBySlug(A)).toEqual([open]);
  });
}
