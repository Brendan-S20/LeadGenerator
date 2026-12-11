import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BusinessFacts, ROUTING_ONLY_FACT_KEYS } from "@/lib/schemas/site";
import { PRACTICE_AREA_RELEASE_ENABLED } from "@/app/_lib/billing/sale-hold";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import {
  AttestationStoreError,
  attestationStoreFor,
  CONFIRMABLE_FACT_KEYS,
  confirmationRows,
  currentConfirmation,
  factValueDigest,
  filesAttestationStore,
  guardedAttestationStore,
  openCorrections,
  postgresAttestationStore,
  recordConfirmation,
  statedFactKeys,
  type AttestationStore,
  type FactAttestationInsert,
  type FactAttestationRecord,
  type FactCorrectionInsert,
  type FactCorrectionRecord,
  type FactAttestationsTable,
  type FactCorrectionsTable,
} from "./attestations";

/**
 * The confirm step's store (L10-kk2): the key list pinned to the facts schema
 * and to 0021, both backends held to one contract (the files backend and the
 * postgres path over an in-memory stand-in for the owed provider tables),
 * tenant isolation, append-only, validation in front of either backend, the
 * SG1 refusal, fail-closed postgres, and the scan that keeps this store away
 * from every page-building path.
 */

const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0021_fact_confirmation.sql"), "utf8");
const MIGRATION_0022 = readFileSync(join(process.cwd(), "supabase/migrations/0022_practice_area_fact.sql"), "utf8").replace(/^\s*--.*$/gm, "");
const MIGRATION_0074 = readFileSync(join(process.cwd(), "supabase/migrations/0074_town_evidence_fact.sql"), "utf8").replace(/^\s*--.*$/gm, "");
const A = "alpha-roofing";
const B = "beta-plumbing";
const SAMPLE = "quarrenby-marine";
const V1 = "1".repeat(64);
const V2 = "2".repeat(64);
const WORDING = "I checked every fact above. They are correct for my business.";

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-000000000001",
  legalName: "Alpha Roofing LLC",
  displayName: "Alpha Roofing",
  phone: "(313) 555-0100",
  city: "Dearborn",
  hours: { mon: "08:00-17:00", tue: "08:00-17:00" },
  services: [{ name: "Roof repair" }],
  licenses: [{ kind: "Residential builder", number: "2101000000" }],
  description: "",
});

describe("the key list", () => {
  it("is every BusinessFacts key but tenantId and sample, so no stated fact escapes confirmation (routing-only keys join when their release is on)", () => {
    // docs/03 ruling kk27: while PRACTICE_AREA_RELEASE_ENABLED is false the
    // routing-only keys (practiceArea) route nothing and are not confirmable;
    // once it is true they must be. sale-hold.test.ts pins the flag to this
    // membership in the other direction.
    const routing = new Set<string>(ROUTING_ONLY_FACT_KEYS);
    const shape = Object.keys(BusinessFacts.shape).filter(
      (k) => k !== "tenantId" && k !== "sample" && (PRACTICE_AREA_RELEASE_ENABLED || !routing.has(k)),
    );
    expect([...CONFIRMABLE_FACT_KEYS].sort()).toEqual(shape.sort());
    expect(new Set(CONFIRMABLE_FACT_KEYS).size).toBe(CONFIRMABLE_FACT_KEYS.length);
    if (PRACTICE_AREA_RELEASE_ENABLED) expect(CONFIRMABLE_FACT_KEYS as readonly string[]).toContain("practiceArea");
    else for (const k of routing) expect(CONFIRMABLE_FACT_KEYS as readonly string[], k).not.toContain(k);
  });

  it("is exactly both of 0074's lists (0022's plus townEvidence), both ways, and a superset of 0001's nine", () => {
    // 0021's two lists, then 0022's two (its reverse comment is stripped): 0022 is 0021 plus practiceArea, at the end.
    const of = (sql: string) => [...sql.matchAll(/'displayName',[\s\S]*?'gallery'(?:,\s*'practiceArea')?(?:,\s*'townEvidence')?/g)].map((m) => [...m[0].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]));
    const lists0021 = of(MIGRATION);
    const lists0022 = of(MIGRATION_0022);
    expect(lists0021).toHaveLength(2);
    expect(lists0022).toHaveLength(2);
    const lists0074 = of(MIGRATION_0074);
    expect(lists0074).toHaveLength(2);
    for (const list of lists0074) expect(list).toEqual([...CONFIRMABLE_FACT_KEYS]);
    for (const list of lists0022) expect([...list, "townEvidence"]).toEqual([...CONFIRMABLE_FACT_KEYS]);
    for (const list of lists0021) expect([...list, "practiceArea", "townEvidence"]).toEqual([...CONFIRMABLE_FACT_KEYS]);
    for (const key of ["displayName", "legalName", "street", "city", "region", "postalCode", "phone", "email", "description"]) {
      expect(CONFIRMABLE_FACT_KEYS as readonly string[]).toContain(key);
    }
  });

  it("states only what is present and not empty, in display order", () => {
    expect(statedFactKeys(FACTS)).toEqual(["displayName", "legalName", "phone", "city", "hours", "services", "licenses"]);
  });

  it("KK6-M1: freeOffers and acceptsTexts are confirmable; texting is stated only when true", () => {
    expect(CONFIRMABLE_FACT_KEYS).toEqual(expect.arrayContaining(["freeOffers", "acceptsTexts"]));
    expect(statedFactKeys({ ...FACTS, acceptsTexts: false, freeOffers: [] })).not.toEqual(expect.arrayContaining(["acceptsTexts"]));
    expect(statedFactKeys({ ...FACTS, acceptsTexts: true, freeOffers: [{ kind: "estimate" }] })).toEqual(expect.arrayContaining(["freeOffers", "acceptsTexts"]));
  });
});

// ---------------------------------------------------- an in-memory stand-in

/** What the owed `Db.factAttestations` and `Db.factCorrections` must behave like, in memory, keyed by slug. */
function memoryTables(): { factAttestations: FactAttestationsTable; factCorrections: FactCorrectionsTable } {
  const attestations = new Map<string, FactAttestationRecord[]>();
  const corrections = new Map<string, FactCorrectionRecord[]>();
  return {
    factAttestations: {
      async insertConfirmation(slug, rows) {
        attestations.set(slug, [...(attestations.get(slug) ?? []), ...rows.map((r) => ({ ...r, id: crypto.randomUUID() }))]);
      },
      async listBySlug(slug) {
        return [...(attestations.get(slug) ?? [])];
      },
    },
    factCorrections: {
      async insert(slug, input) {
        const row: FactCorrectionRecord = { ...input, fields: [...input.fields], id: crypto.randomUUID(), resolvedAt: null, resolvedBy: null, resolution: null };
        corrections.set(slug, [...(corrections.get(slug) ?? []), row]);
        return row;
      },
      async listBySlug(slug) {
        return [...(corrections.get(slug) ?? [])];
      },
      async resolve(slug, id, act) {
        const list = corrections.get(slug) ?? [];
        const i = list.findIndex((c) => c.id === id);
        if (i === -1) throw new AttestationStoreError("not_found", "no such correction for this tenant");
        if (list[i]!.resolvedAt !== null) throw new AttestationStoreError("already_resolved", "resolved");
        list[i] = { ...list[i]!, ...act };
        return list[i]!;
      },
    },
  };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-attest-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  setStoreDbForTests(null);
});

const backends: Array<[string, () => AttestationStore]> = [
  ["files", () => guardedAttestationStore(filesAttestationStore(dir))],
  ["postgres over the provider-table contract", () => guardedAttestationStore(postgresAttestationStore(memoryTables())!)],
];

function report(over: Partial<FactCorrectionInsert> = {}): FactCorrectionInsert {
  return { factsVersion: V1, fields: ["phone"], note: "That is our old number.", reportedBy: "acct_a", reportedAt: "2026-09-29T15:00:00.000Z", ...over };
}

describe.each(backends)("the store, %s", (_name, make) => {
  it("records a confirmation: one row per stated fact, one version, one group, who, when, the wording and each value's digest", async () => {
    const store = make();
    const { confirmationId, rows } = await recordConfirmation(A, { facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING, now: new Date("2026-09-29T12:00:00.000Z") }, store);
    const stored = await store.attestations.listBySlug(A);
    expect(stored).toHaveLength(rows.length);
    expect(stored.map((r) => r.field)).toEqual(statedFactKeys(FACTS));
    for (const row of stored) {
      expect(row).toMatchObject({ confirmationId, factsVersion: V1, actor: "acct_a", attestationWording: WORDING, createdAt: "2026-09-29T12:00:00.000Z", provenance: "operator" });
      expect(row.confirmedValueSha256).toBe(factValueDigest(FACTS[row.field]));
    }
    expect(currentConfirmation(stored, FACTS, V1)).toMatchObject({ confirmationId, actor: "acct_a" });
  });

  it("tenant isolation: a confirmation and a report on one tenant are invisible to, and cannot be resolved through, another", async () => {
    const store = make();
    await recordConfirmation(A, { facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING }, store);
    const reported = await store.corrections.insert(A, report());
    expect(await store.attestations.listBySlug(B)).toEqual([]);
    expect(await store.corrections.listBySlug(B)).toEqual([]);
    expect(currentConfirmation(await store.attestations.listBySlug(B), FACTS, V1)).toBeNull();
    await expect(store.corrections.resolve(B, reported.id, { resolvedBy: "Brendan", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "no_change_needed" })).rejects.toMatchObject({ code: "not_found" });
    expect(openCorrections(await store.corrections.listBySlug(A))).toHaveLength(1);
  });

  it("a report stays open until resolved, is resolved once, and keeps what the owner said", async () => {
    const store = make();
    const reported = await store.corrections.insert(A, report({ fields: ["phone", "hours"] }));
    expect(openCorrections(await store.corrections.listBySlug(A)).map((c) => c.id)).toEqual([reported.id]);
    const act = { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" as const };
    await store.corrections.resolve(A, reported.id, act);
    const [after] = await store.corrections.listBySlug(A);
    expect(after).toMatchObject({ ...act, note: "That is our old number.", fields: ["phone", "hours"], reportedBy: "acct_a" });
    expect(openCorrections(await store.corrections.listBySlug(A))).toEqual([]);
    await expect(store.corrections.resolve(A, reported.id, { ...act, resolution: "no_change_needed" })).rejects.toMatchObject({ code: "already_resolved" });
  });

  it("refuses what 0021 would refuse, before the backend sees it", async () => {
    const store = make();
    const rows = confirmationRows({ facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING });
    const bad: Array<[string, FactAttestationInsert[]]> = [
      ["empty", []],
      ["two versions", [rows[0]!, { ...rows[1]!, factsVersion: V2 }]],
      ["two groups", [rows[0]!, { ...rows[1]!, confirmationId: crypto.randomUUID() }]],
      ["a fact twice", [rows[0]!, rows[0]!]],
      ["not a fact", [{ ...rows[0]!, field: "rating" as never }]],
      ["blank wording", rows.map((r) => ({ ...r, attestationWording: " " }))],
      ["no actor", rows.map((r) => ({ ...r, actor: "" }))],
      ["a bad digest", [{ ...rows[0]!, confirmedValueSha256: "abc" }]],
      ["a bad version", rows.map((r) => ({ ...r, factsVersion: "v1" }))],
    ];
    for (const [what, input] of bad) {
      await expect(store.attestations.insertConfirmation(A, input), what).rejects.toMatchObject({ code: "invalid" });
    }
    const badReports: Array<[string, FactCorrectionInsert]> = [
      ["says nothing", report({ fields: [], note: "" })],
      ["not a fact", report({ fields: ["rating" as never] })],
      ["a fact twice", report({ fields: ["phone", "phone"] })],
      ["over the cap", report({ note: "x".repeat(1001) })],
      ["not cleaned", report({ note: " padded " })],
      ["a control character", report({ note: "a\u0007b" })],
      ["a bad version", report({ factsVersion: "v1" })],
    ];
    for (const [what, input] of badReports) {
      await expect(store.corrections.insert(A, input), what).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(store.corrections.resolve(A, "not-a-uuid", { resolvedBy: "B", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" })).rejects.toMatchObject({ code: "not_found" });
    await expect(store.corrections.resolve(A, crypto.randomUUID(), { resolvedBy: " ", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" })).rejects.toMatchObject({ code: "invalid" });
    await expect(store.corrections.resolve(A, crypto.randomUUID(), { resolvedBy: "B", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "fixed" as never })).rejects.toMatchObject({ code: "invalid" });
    expect(await store.attestations.listBySlug(A)).toEqual([]);
    expect(await store.corrections.listBySlug(A)).toEqual([]);
  });

  it("refuses a sample (SG1) and a slug that could leave the tenant's directory", async () => {
    const store = make();
    const rows = confirmationRows({ facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING });
    await expect(store.attestations.insertConfirmation(SAMPLE, rows)).rejects.toBeInstanceOf(SampleRecordRefusal);
    await expect(store.corrections.insert(SAMPLE, report())).rejects.toBeInstanceOf(SampleRecordRefusal);
    for (const slug of ["../alpha-roofing", "Alpha", "a/b", ""]) {
      await expect(store.attestations.listBySlug(slug), slug).rejects.toMatchObject({ code: "invalid" });
      await expect(store.corrections.insert(slug, report()), slug).rejects.toMatchObject({ code: "invalid" });
    }
  });
});

describe("currentConfirmation", () => {
  const record = (rows: FactAttestationInsert[]): FactAttestationRecord[] => rows.map((r) => ({ ...r, id: crypto.randomUUID() }));

  it("counts only a confirmation of this version that covers every stated fact with its current value", () => {
    const full = record(confirmationRows({ facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING }));
    expect(currentConfirmation(full, FACTS, V1)).not.toBeNull();
    // Another version: never counts.
    expect(currentConfirmation(full, FACTS, V2)).toBeNull();
    // A fact missing from the group: does not count.
    expect(currentConfirmation(full.filter((r) => r.field !== "licenses"), FACTS, V1)).toBeNull();
    // A value that changed under the same version label: does not count.
    const changed = { ...FACTS, phone: "(313) 555-0199" };
    expect(currentConfirmation(full, changed, V1)).toBeNull();
    // A newly stated fact the owner never saw: does not count.
    expect(currentConfirmation(full, { ...FACTS, warranty: "Ten years on labor." }, V1)).toBeNull();
    // Two partial confirmations never add up to one.
    const half = Math.floor(full.length / 2);
    const a = record(confirmationRows({ facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING })).slice(0, half);
    const b = record(confirmationRows({ facts: FACTS, factsVersion: V1, actor: "acct_a", wording: WORDING })).slice(half);
    expect(currentConfirmation([...a, ...b], FACTS, V1)).toBeNull();
  });
});

describe("the files backend", () => {
  it("writes under the tenant's own directory, appends, and never skips a line it cannot read", async () => {
    const store = guardedAttestationStore(filesAttestationStore(dir));
    await store.corrections.insert(A, report());
    expect(readdirSync(dir)).toEqual([A]);
    expect(readdirSync(join(dir, A))).toEqual(["corrections.jsonl"]);
    appendFileSync(join(dir, A, "corrections.jsonl"), '{"kind":"reported","id":"x"}\n');
    await expect(store.corrections.listBySlug(A)).rejects.toMatchObject({ code: "corrupt" });
  });

  it("0031: a resolution stored with a legacy Michigan source reads as the state-neutral name, and a legacy name is never written", async () => {
    const store = guardedAttestationStore(filesAttestationStore(dir));
    const legacy = [
      ["State Bar of Michigan directory", "State bar directory"],
      ["DIFS licence lookup", "State insurance regulator lookup"],
      ["LARA", "State licensing agency lookup"],
    ] as const;
    const ids: string[] = [];
    for (const [i, [old]] of legacy.entries()) {
      const open = await store.corrections.insert(A, report({ fields: ["practiceArea"], reportedAt: `2026-09-29T15:00:0${i}.000Z` }));
      ids.push(open.id);
      const line = { kind: "resolved", id: open.id, resolvedBy: "Old Hand", resolvedAt: "2026-09-30T09:00:00.000Z", resolution: "facts_updated", verifiedSource: old };
      appendFileSync(join(dir, A, "corrections.jsonl"), `${JSON.stringify(line)}\n`);
    }
    const rows = await store.corrections.listBySlug(A);
    expect(ids.map((id) => rows.find((r) => r.id === id)?.verifiedSource)).toEqual(legacy.map(([, now]) => now));

    const open = await store.corrections.insert(A, report({ fields: ["practiceArea"], reportedAt: "2026-09-29T15:00:09.000Z" }));
    for (const [old] of legacy) {
      await expect(
        store.corrections.resolve(A, open.id, { resolvedBy: "Brendan North", resolvedAt: "2026-10-01T10:00:00.000Z", resolution: "facts_updated", verifiedSource: old as never }),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    expect(readFileSync(join(dir, A, "corrections.jsonl"), "utf8").split("\n").filter((l) => l.includes(open.id))).toHaveLength(1);
  });
});

describe("postgres fails closed until the provider carries both tables", () => {
  it("returns null for a Db without them, or with only one, and a store over one that has both", () => {
    const both = memoryTables();
    expect(postgresAttestationStore({})).toBeNull();
    expect(postgresAttestationStore({ factAttestations: both.factAttestations })).toBeNull();
    expect(postgresAttestationStore({ factCorrections: both.factCorrections })).toBeNull();
    expect(postgresAttestationStore({ factAttestations: { listBySlug: both.factAttestations.listBySlug }, factCorrections: both.factCorrections })).toBeNull();
    expect(postgresAttestationStore(both)).not.toBeNull();
  });

  it("attestationStoreFor('postgres') is null over today's Db shape", () => {
    setStoreDbForTests({ kind: "fake" } as never);
    expect(attestationStoreFor("postgres")).toBeNull();
    expect(attestationStoreFor("files")).not.toBeNull();
  });
});

describe("no page is built from this store", () => {
  // The owner's note is for the operator. Nothing that plans, writes, renders,
  // gates or serves a site may import the store or the step's logic, so no
  // free text reaches a generated page by any path.
  const SRC = join(process.cwd(), "src");
  const ALLOWED = new Set([
    "app/_lib/sites/attestations.ts",
    "app/_lib/sites/attestations-cli.ts",
    "app/_lib/accounts/fact-confirm.ts",
    "app/_lib/accounts/fact-confirm-copy.ts",
    "app/_lib/accounts/fact-confirm-gate.ts",
    "app/_lib/ops/dashboard.ts",
    // Issue #227: the owner-entered address ledger takes only the facts root
    // and the value digest from this module; it reads no confirmation, no
    // correction and no note, and builds no page.
    "app/_lib/sites/owner-entered-facts.ts",
    "app/control/account/actions.ts",
    // ADR-0067: the checks `chooseTierAction` ran inline, moved verbatim into one function the hosted and embedded paths share.
    "app/_lib/billing/embedded/checkout-preflight.ts",
    "app/control/account/page.tsx",
    "app/control/account/view.tsx",
    "app/control/account/facts-step.tsx",
    // KK6-F5: the regenerate's preflight reads confirmation rows only and
    // answers with a closed refusal, never content; pinned below to read no
    // correction and no note.
    "app/_lib/sites/facts-confirmed.ts",
    // KK23-F5a: the operator's read-only count reads confirmation rows only
    // and prints counts; KK22-T1 (report-fence.test.ts) holds it off the
    // report table, since it is not a pinned reader.
    "app/_lib/ops/facts-confirm-audit.ts",
    // KK25-C1: checkout continue and the fake approve re-read the step's gate
    // (`checkoutRefusal(loadFactsGate)`) before settlement; they build no page.
    "app/control/checkout/actions.ts",
    "app/control/checkout/fake/[sessionId]/actions.ts",
    // ADR-0034: the publish step reads the same gate (`checkoutAllowed(loadFactsGate)`)
    // as a precondition and refuses on it; it reads no row and builds no page from this store.
    "app/_lib/publish/publish.ts",
    // Issue #98: the readiness dry run reports the owner path's facts gate, read only.
    "app/_lib/publish/outreach.ts",
    // kk31: the ops tenant detail reads one copy constant (PRACTICE_AREA_LABELS)
    // to show the practice area by its approved label; no store, no page built.
    "app/_lib/ops/tenant-detail.ts",
    // ll2, landing v5: the landing reads one flag constant
    // (FACT_CONFIRM_STEP_ENABLED from fact-confirm-flag) to choose its step
    // count; it builds no page from the store and reads no row.
    "app/control/_components/landing-conditions.ts",
    // The pricing lineup reads the same flag constant as its `fact_confirm`
    // condition, to tag "Written only from facts you confirm"; no store, no row.
    "app/_lib/billing/copy.ts",
    // Issue #99, ADR-0039: the ops fact edit. The rules and the write handler
    // resolve an owner's report (the browser replacement for the CLI); the
    // page's loader reads the step's gate to say whether the owner's review
    // holds; the edit ledger shares the facts root. None builds a page.
    "app/_lib/ops/fact-edit.ts",
    "app/_lib/ops/fact-edit-write.ts",
    "app/_lib/ops/fact-edit-view.ts",
    "app/_lib/ops/fact-edit-store.ts",
    // Issue #168: the status model's stage reads the step's gate kind (a
    // claimed business is ready to subscribe only once confirmed); the list
    // reads it for claimed rows only. No row is shown and no page is built.
    "app/_lib/ops/prospect-status.ts",
    // Issue #41, ADR-0055: the ops index approval screen's read-only loader
    // reads the step's gate to say whether the owner confirmed the facts the
    // LocalBusiness markup is built from. It builds no page and reads no
    // note; the serving verdict (`app/_lib/indexing/approve.ts`) imports
    // nothing from this store.
    "app/_lib/ops/indexing-review.ts",
    // Issue #64: the GBP drift builder reads the step's gate (`loadFactsGate`) and
    // only a confirmed, non-draft gate lets its confirmed values through, to
    // plan a profile sync. Read only; no row is shown and no page is built.
    "app/_lib/gbp/drift-wiring.ts",
  ]);
  function walk(d: string): string[] {
    return readdirSync(d).flatMap((name) => {
      const p = join(d, name);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
    });
  }

  it("the KK6-F5 check reads confirmations only: no correction, no note, and nothing but a closed refusal leaves it", () => {
    const source = readFileSync(join(SRC, "app/_lib/sites/facts-confirmed.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(source).not.toMatch(/corrections|\bnote\b|openCorrections/);
    expect(source).toMatch(/export type PaidFactsRefusal = "facts_unconfirmed" \| "facts_confirm_unavailable";/);
  });

  it("only the confirm step, the account page, the ops dashboard and the CLI import it", () => {
    const importers = walk(SRC)
      .filter((file) => /from\s+["'](@\/app\/_lib\/sites\/attestations|\.\/attestations|@\/app\/_lib\/accounts\/fact-confirm|\.\/fact-confirm|\.\/facts-step)/.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    // The db provider implements the two tables (their shapes are declared
    // here), so it may import them. Nothing else under src/lib may: that is
    // where sites are planned, written, gated and rendered.
    const provider = (f: string) => f.startsWith("lib/providers/db/");
    for (const file of importers.filter((f) => !provider(f))) expect(ALLOWED, file).toContain(file);
    expect(importers.filter((f) => f.startsWith("lib/") && !provider(f))).toEqual([]);
  });
});
