/**
 * `factAttestations` and `factCorrections` (0021, L10-kk2) on the fake: the
 * shared contract, plus what only the fake can show without a cluster. The
 * provider's shapes are held assignable to the app's
 * (src/app/_lib/sites/attestations.ts reads both namespaces off `Db` by
 * name), the field list is pinned to the app's and to 0021's two CHECK lists,
 * and the app's own guarded store runs over the fake end to end.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  CONFIRMABLE_FACT_KEYS,
  CORRECTION_NOTE_MAX,
  CORRECTION_RESOLUTIONS,
  currentConfirmation,
  guardedAttestationStore,
  openCorrections,
  postgresAttestationStore,
  recordConfirmation,
  type FactAttestationsTable as AppFactAttestationsTable,
  type FactCorrectionsTable as AppFactCorrectionsTable,
} from "@/app/_lib/sites/attestations";
import { LEGACY_PRACTICE_AREA_SOURCES, PRACTICE_AREA_SOURCES, STORED_PRACTICE_AREA_SOURCES } from "@/app/_lib/sites/practice-area-sources";
import { A, confirmation, factConfirmContract, report, V1 } from "./fact-confirm-contract";
import { fakeDb, FAKE_NORTH_ORG_ID } from "./fake";
import {
  FACT_CONFIRM_FIELDS,
  FACT_CORRECTION_NOTE_MAX,
  FACT_CORRECTION_RESOLUTIONS,
  FACT_CORRECTION_LEGACY_SOURCES,
  FACT_CORRECTION_STORED_SOURCES,
  FACT_CORRECTION_VERIFIED_SOURCES,
  currentVerifiedSource,
  type FactCorrectionStoredSource,
  type FactAttestationsTable,
  type FactCorrectionsTable,
} from "./types";

describe("fact confirmation on the fake", () => {
  factConfirmContract({
    db: () => fakeDb(),
    async seed(db, slugs) {
      for (const slug of slugs) await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
    },
  });
});

describe("the provider's fact confirmation surface is the app's", () => {
  it("both tables are assignable to the app's declared shapes", () => {
    expectTypeOf<FactAttestationsTable>().toMatchTypeOf<AppFactAttestationsTable>();
    expectTypeOf<FactCorrectionsTable>().toMatchTypeOf<AppFactCorrectionsTable>();
  });

  it("the field list, the note cap and the resolutions match the app's, in order", () => {
    expect([...FACT_CONFIRM_FIELDS]).toEqual([...CONFIRMABLE_FACT_KEYS]);
    expect(FACT_CORRECTION_NOTE_MAX).toBe(CORRECTION_NOTE_MAX);
    expect([...FACT_CORRECTION_RESOLUTIONS]).toEqual([...CORRECTION_RESOLUTIONS]);
  });

  it("the verified sources are the app's practice-area sources, and 0031's closed CHECK is them plus the legacy names, in order (ruling kk28, issue #40)", () => {
    expect([...FACT_CORRECTION_VERIFIED_SOURCES]).toEqual([...PRACTICE_AREA_SOURCES]);
    expect(FACT_CORRECTION_LEGACY_SOURCES).toEqual(LEGACY_PRACTICE_AREA_SOURCES);
    expect([...FACT_CORRECTION_STORED_SOURCES]).toEqual([...STORED_PRACTICE_AREA_SOURCES]);
    expect([...FACT_CORRECTION_STORED_SOURCES]).toEqual([...FACT_CORRECTION_VERIFIED_SOURCES, ...Object.keys(FACT_CORRECTION_LEGACY_SOURCES)]);
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0031_practice_area_source_names.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    const check = /constraint fact_corrections_verified_source_check check \(verified_source is null or verified_source in \(([^)]*)\)\)/.exec(sql);
    expect(check, "0031's verified_source CHECK").not.toBeNull();
    expect([...check![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...FACT_CORRECTION_STORED_SOURCES]);
    // And the rule the provider mirrors before writing, from 0023: a source only on a practice-area report.
    const sql0023 = readFileSync(join(process.cwd(), "supabase/migrations/0023_fact_correction_verified_source.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    expect(sql0023).toContain("check (verified_source is null or 'practiceArea' = any(fields))");
  });

  it("every legacy name reads as its current name, and only current names are accepted on write", () => {
    for (const [legacy, current] of Object.entries(FACT_CORRECTION_LEGACY_SOURCES)) {
      expect(currentVerifiedSource(legacy as FactCorrectionStoredSource)).toBe(current);
      expect(FACT_CORRECTION_VERIFIED_SOURCES as readonly string[]).not.toContain(legacy);
      expect(FACT_CORRECTION_VERIFIED_SOURCES as readonly string[]).toContain(current);
    }
    for (const source of FACT_CORRECTION_VERIFIED_SOURCES) expect(currentVerifiedSource(source)).toBe(source);
  });

  it("the field list is exactly both of 0074's CHECK lists (0022's plus townEvidence), both ways, and the cap and resolutions are 0021's", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0021_fact_confirmation.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    const sql0022 = readFileSync(join(process.cwd(), "supabase/migrations/0022_practice_area_fact.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    const listsOf = (text: string) =>
      [...text.matchAll(/(?:field in \(|fields <@ array\[)([^)\]]+)[)\]]/g)].map((m) => [...m[1]!.matchAll(/'([A-Za-z]+)'/g)].map((k) => k[1]));
    const lists = listsOf(sql);
    const lists0022 = listsOf(sql0022);
    expect(lists).toHaveLength(2);
    expect(lists0022).toHaveLength(2);
    const lists0074 = listsOf(readFileSync(join(process.cwd(), "supabase/migrations/0074_town_evidence_fact.sql"), "utf8").replace(/^\s*--.*$/gm, ""));
    expect(lists0074).toHaveLength(2);
    for (const list of lists0074) expect(list).toEqual([...FACT_CONFIRM_FIELDS]);
    for (const list of lists0022) expect([...list, "townEvidence"]).toEqual([...FACT_CONFIRM_FIELDS]);
    for (const list of lists) expect([...list, "practiceArea", "townEvidence"]).toEqual([...FACT_CONFIRM_FIELDS]);
    expect(sql).toContain(`length(note) <= ${FACT_CORRECTION_NOTE_MAX}`);
    expect(sql).toContain(`resolution in (${FACT_CORRECTION_RESOLUTIONS.map((r) => `'${r}'`).join(",")})`);
  });

  it("the app's guarded store picks both tables up off the fake by name and records, reads and resolves through them", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: A });
    const inner = postgresAttestationStore(db);
    expect(inner).not.toBeNull();
    const store = guardedAttestationStore(inner!);
    const facts = { displayName: "Alpha Roofing", phone: "(555) 010-0100", hours: [{ day: "mon", open: "08:00", close: "17:00" }] };
    const { confirmationId } = await recordConfirmation(A, { facts, factsVersion: V1, actor: "acct_owner_a", wording: "I checked every fact above." }, store);
    expect(currentConfirmation(await store.attestations.listBySlug(A), facts, V1)).toMatchObject({ confirmationId, actor: "acct_owner_a" });
    const reported = await store.corrections.insert(A, report());
    expect(openCorrections(await store.corrections.listBySlug(A)).map((c) => c.id)).toEqual([reported.id]);
    await store.corrections.resolve(A, reported.id, { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "no_change_needed" });
    expect(openCorrections(await store.corrections.listBySlug(A))).toEqual([]);
    // What the fake holds carries a digest per fact, never the value.
    // The number is searched for whole: a bare "555" turns up by chance in random ids and timestamps (issue #629).
    const rows = await db.factAttestations.listBySlug(A);
    expect(rows.find((r) => r.field === "phone")?.confirmedValueSha256).toMatch(/^[0-9a-f]{64}$/);
    const held = JSON.stringify(rows);
    expect(held).not.toContain("(555) 010-0100");
    expect(held).not.toMatch(/555\D{0,3}010\D{0,3}0100/);
  });
});

describe("the fake's fact confirmation bookkeeping", () => {
  it("counts both tables, and a refused confirmation adds nothing", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: A });
    await db.factAttestations.insertConfirmation(A, confirmation(["phone", "email", "hours"]));
    await db.factCorrections.insert(A, report());
    const bad = confirmation(["phone", "email"]);
    await expect(db.factAttestations.insertConfirmation(A, [bad[0]!, { ...bad[1]!, factsVersion: "b".repeat(64) }])).rejects.toMatchObject({ kind: "invalid_request" });
    expect(db.counts()).toMatchObject({ factAttestations: 3, factCorrections: 1 });
  });

  it("an attestation is 0019's fact_attestations purge blocker; a lone report is not a blocker label", async () => {
    let clock = new Date("2026-06-01T00:00:00.000Z");
    const db = fakeDb({ now: () => clock });
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: A, purgeAfter: "2026-07-01T00:00:00.000Z" });
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "bravo-heating", purgeAfter: "2026-07-01T00:00:00.000Z" });
    await db.factAttestations.insertConfirmation(A, confirmation(["phone"]));
    await db.factCorrections.insert("bravo-heating", report());
    clock = new Date("2027-01-01T00:00:00.000Z");
    const bySlug = Object.fromEntries((await db.previewPurge.run({ limit: 10 })).map((r) => [r.slug, r]));
    expect(bySlug[A]).toMatchObject({ outcome: "skipped", reasons: ["fact_attestations"] });
    // 0019's blocker list has no fact_corrections label; 0021's restrict FK refuses the delete itself.
    expect(bySlug["bravo-heating"]).toMatchObject({ outcome: "would_purge", reasons: [] });
  });
});
