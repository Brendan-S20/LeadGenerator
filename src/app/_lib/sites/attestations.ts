import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { isDbError } from "@/lib/providers/db";
import { canonicalJson } from "./inputs";
import {
  currentPracticeAreaSource,
  PRACTICE_AREA_SOURCES,
  STORED_PRACTICE_AREA_SOURCES,
  type PracticeAreaSource,
} from "./practice-area-sources";

/**
 * The owner's confirm step, stored: `fact_attestations` rows for a
 * confirmation and `fact_corrections` rows for a report that a fact is wrong.
 * Compliance item L10-kk2 (docs/03, ruling 2026-09-29, sprint kk3), INV-9,
 * ADR-0004's ledger discipline, migration 0021.
 *
 * A confirmation is one act over every fact the site states: one row per fact,
 * all naming the same `factsVersion` (the sha256 of the canonical facts the
 * owner was shown, the digest a stored site records as `inputs.factsSha256`)
 * and the same `confirmationId`. Each row records who (the account id), when,
 * the wording the owner ticked, and the sha256 of that fact's canonical value.
 * Never the value itself: the value lives on the tenant's record, and the
 * digest is tamper evidence for it.
 *
 * A correction is the owner saying a fact is wrong: which facts (the same
 * closed key list) and a note for the operator. The owner never edits a fact
 * here, and nothing that generates or renders a page reads this module (a test
 * scans for it). A correction holds checkout for that tenant until an operator
 * resolves it, once, with a named actor and one of two closed outcomes.
 *
 * Both tables are append-only in both backends. Every write goes through the
 * guarded store below, which refuses a sample slug (SG1, `tenant_store`), a
 * malformed slug, and any row the migration's CHECKs would refuse, before the
 * backend sees it.
 *
 * Backends (ADR-0017; `DATA_BACKEND` read once, at module load):
 *   - files: `<root>/<slug>/attestations.jsonl` and `<root>/<slug>/corrections.jsonl`,
 *     append-only JSON lines. The root is `NORTHLIGHT_FACT_CONFIRM_DIR`, else
 *     `facts/` under the accounts root (gitignored with it). A correction's
 *     resolution is a second line naming it, never a rewrite.
 *   - postgres: `fact_attestations` and `fact_corrections` (0021), through
 *     the db provider's `factAttestations` and `factCorrections`. JOIN POINT:
 *     those two tables are the integrations-engineer's to add to `Db` in
 *     `src/lib/providers/db/`, with exactly the shapes `FactAttestationsTable`
 *     and `FactCorrectionsTable` below. Until both exist, postgres mode FAILS
 *     CLOSED: `attestationStoreFor` returns null, the confirm step shows its
 *     unavailable line, and checkout refuses. The same shape as 0015's
 *     `magicLinkUses` before it landed.
 */

const BACKEND = selectDataBackend();

/**
 * Every fact key `BusinessFacts` carries except `tenantId` (identity) and
 * `sample` (not a fact). Display order for the confirm step. Pinned both ways:
 * to the zod shape, and to the two lists in 0021's CHECKs, by
 * `attestations.test.ts`, so a new fact cannot reach a site without being
 * confirmable, and the store cannot drift from the database.
 */
export const CONFIRMABLE_FACT_KEYS = [
  "displayName",
  "legalName",
  "phone",
  "email",
  "street",
  "city",
  "region",
  "postalCode",
  "serviceArea",
  "hours",
  "services",
  "description",
  "yearFounded",
  "licenses",
  "insuranceLiability",
  "certifications",
  "warranty",
  "financing",
  "responsePromise",
  "freeOffers",
  "acceptsTexts",
  "diagnosticFee",
  "jobsCompleted",
  "priceRanges",
  "priceDrivers",
  "differentiators",
  "methodology",
  "people",
  "brands",
  "insuranceAccepted",
  "specialties",
  "gallery",
  // 0022 (PB1 option B, rulings kk27 and kk29): routing-only, confirmed like any fact.
  "practiceArea",
  // 0072 (issue #487): the owner's own job, detail and review per town.
  "townEvidence",
] as const;

export type ConfirmableFactKey = (typeof CONFIRMABLE_FACT_KEYS)[number];

export function isConfirmableFactKey(value: string): value is ConfirmableFactKey {
  return (CONFIRMABLE_FACT_KEYS as readonly string[]).includes(value);
}

/** 0021's cap on the owner's note. */
export const CORRECTION_NOTE_MAX = 1000;

export const CORRECTION_RESOLUTIONS = ["facts_updated", "no_change_needed"] as const;
export type CorrectionResolution = (typeof CORRECTION_RESOLUTIONS)[number];

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ------------------------------------------------------------------- shapes

/** One `fact_attestations` row of a confirmation, as written. */
export interface FactAttestationInsert {
  readonly confirmationId: string;
  readonly factsVersion: string;
  readonly field: ConfirmableFactKey;
  /**
   * `operator`: the value came from the preview record an operator compiled
   * from the business's own site, registries and research (PV3), and the
   * owner confirmed it as shown. 0001's provenance set; never a Google value.
   */
  readonly provenance: "operator";
  /** No Places suggestion is shown on this path (INV-21). */
  readonly suggestionShown: false;
  readonly suggestionMatch: "no_suggestion_shown";
  readonly confirmedValueSha256: string;
  /** The exact words the owner ticked, verbatim. */
  readonly attestationWording: string;
  /** The account id of the signed-in owner. Never a typed name. */
  readonly actor: string;
  readonly createdAt: string;
}

export interface FactAttestationRecord extends FactAttestationInsert {
  readonly id: string;
}

export interface FactCorrectionInsert {
  readonly factsVersion: string;
  readonly fields: readonly ConfirmableFactKey[];
  /** For the operator only. Never reaches a generated page. */
  readonly note: string;
  /** The account id of the signed-in owner. */
  readonly reportedBy: string;
  readonly reportedAt: string;
}

export interface FactCorrectionResolutionAct {
  /** The operator's name, as the stock and photo CLIs take it. */
  readonly resolvedBy: string;
  readonly resolvedAt: string;
  readonly resolution: CorrectionResolution;
  /**
   * 0023 (docs/03 rulings kk27 item 2, kk28): the source the operator checked,
   * by name, only on a report naming practiceArea, set only by the resolution.
   */
  readonly verifiedSource?: PracticeAreaSource;
}

export interface FactCorrectionRecord extends FactCorrectionInsert {
  readonly id: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
  readonly resolution: CorrectionResolution | null;
  /** Present only on a report resolved with a source (0023). */
  readonly verifiedSource?: PracticeAreaSource;
}

/**
 * The db provider table this module needs, for the integrations-engineer to
 * add to `Db` as `factAttestations`. Slug-keyed like every tenant table there:
 * the adapter resolves the tenant id and never crosses tenants.
 */
export interface FactAttestationsTable {
  /** Inserts every row of one confirmation in one statement: all or none. */
  insertConfirmation(slug: string, rows: readonly FactAttestationInsert[]): Promise<void>;
  /** This tenant's rows that carry a `facts_version` (0021), oldest first. */
  listBySlug(slug: string): Promise<FactAttestationRecord[]>;
}

/** The db provider table this module needs, as `Db.factCorrections`. */
export interface FactCorrectionsTable {
  insert(slug: string, input: FactCorrectionInsert): Promise<FactCorrectionRecord>;
  /** This tenant's corrections, oldest first. */
  listBySlug(slug: string): Promise<FactCorrectionRecord[]>;
  /** Sets the resolution once. Rejects an unknown id, another tenant's id, or one already resolved. */
  resolve(slug: string, id: string, act: FactCorrectionResolutionAct): Promise<FactCorrectionRecord>;
}

export interface AttestationStore {
  readonly attestations: FactAttestationsTable;
  readonly corrections: FactCorrectionsTable;
}

export class AttestationStoreError extends Error {
  readonly code: "invalid" | "not_found" | "already_resolved" | "corrupt";
  constructor(code: AttestationStoreError["code"], message: string) {
    super(message);
    this.name = "AttestationStoreError";
    this.code = code;
  }
}

// ------------------------------------------------------------ digests

/** The sha256 of one fact's canonical value (key order independent, like `factsDigest`). */
export function factValueDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

/**
 * A fact is stated when it is present and not empty: no blank string, no
 * empty list or object, and a boolean only when true (`acceptsTexts: false`
 * puts nothing on a site, so there is nothing to confirm).
 */
export function isStated(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

/** The confirmable keys the facts actually state, in display order. */
export function statedFactKeys(facts: Readonly<Record<string, unknown>>): ConfirmableFactKey[] {
  return CONFIRMABLE_FACT_KEYS.filter((key) => isStated(facts[key]));
}

// ------------------------------------------------------------- validation

function assertSlug(slug: string): void {
  if (!SLUG.test(slug)) throw new AttestationStoreError("invalid", "not a tenant slug");
}

function assertIso(value: string, what: string): void {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new AttestationStoreError("invalid", `${what} is not a time`);
}

function assertConfirmation(rows: readonly FactAttestationInsert[]): void {
  if (rows.length === 0) throw new AttestationStoreError("invalid", "a confirmation names at least one fact");
  const first = rows[0]!;
  if (!UUID.test(first.confirmationId)) throw new AttestationStoreError("invalid", "confirmationId is not a uuid");
  if (!SHA256.test(first.factsVersion)) throw new AttestationStoreError("invalid", "factsVersion is not a sha256");
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.confirmationId !== first.confirmationId || row.factsVersion !== first.factsVersion) {
      throw new AttestationStoreError("invalid", "one confirmation names one version");
    }
    if (row.actor !== first.actor || row.createdAt !== first.createdAt || row.attestationWording !== first.attestationWording) {
      throw new AttestationStoreError("invalid", "one confirmation has one actor, time and wording");
    }
    if (!isConfirmableFactKey(row.field)) throw new AttestationStoreError("invalid", "not a confirmable fact");
    if (seen.has(row.field)) throw new AttestationStoreError("invalid", "a fact appears twice in one confirmation");
    seen.add(row.field);
    if (row.provenance !== "operator" || row.suggestionShown !== false || row.suggestionMatch !== "no_suggestion_shown") {
      throw new AttestationStoreError("invalid", "this path records operator provenance and no suggestion");
    }
    if (!SHA256.test(row.confirmedValueSha256)) throw new AttestationStoreError("invalid", "confirmedValueSha256 is not a sha256");
    if (row.attestationWording.trim() === "") throw new AttestationStoreError("invalid", "the wording is blank");
    if (row.actor.trim() === "") throw new AttestationStoreError("invalid", "no actor");
    assertIso(row.createdAt, "createdAt");
  }
}

/**
 * The owner's note, cleaned: control characters other than a line break are
 * dropped, line breaks normalized, then trimmed. Refused over the cap rather
 * than cut, so the operator never reads half of what was said.
 */
export function cleanCorrectionNote(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .trim();
}

function assertCorrection(input: FactCorrectionInsert): void {
  if (!SHA256.test(input.factsVersion)) throw new AttestationStoreError("invalid", "factsVersion is not a sha256");
  if (new Set(input.fields).size !== input.fields.length) throw new AttestationStoreError("invalid", "a fact is named twice");
  for (const field of input.fields) {
    if (!isConfirmableFactKey(field)) throw new AttestationStoreError("invalid", "not a confirmable fact");
  }
  if (input.note !== cleanCorrectionNote(input.note)) throw new AttestationStoreError("invalid", "the note is not cleaned");
  if (input.note.length > CORRECTION_NOTE_MAX) throw new AttestationStoreError("invalid", "the note is over the cap");
  if (input.fields.length === 0 && input.note === "") throw new AttestationStoreError("invalid", "a report names a fact or says something");
  if (input.reportedBy.trim() === "") throw new AttestationStoreError("invalid", "no reporter");
  assertIso(input.reportedAt, "reportedAt");
}

function assertResolution(act: FactCorrectionResolutionAct): void {
  if (!(CORRECTION_RESOLUTIONS as readonly string[]).includes(act.resolution)) {
    throw new AttestationStoreError("invalid", "not a resolution");
  }
  if (act.resolvedBy.trim() === "") throw new AttestationStoreError("invalid", "a resolution names its operator");
  assertIso(act.resolvedAt, "resolvedAt");
  if (act.verifiedSource !== undefined && !(PRACTICE_AREA_SOURCES as readonly string[]).includes(act.verifiedSource)) {
    throw new AttestationStoreError("invalid", "not a verified source from the closed list");
  }
}

/**
 * The store every caller gets: validation and the SG1 refusal in front of
 * either backend, so the files backend and the db adapter see only rows the
 * migration would admit.
 */
export function guardedAttestationStore(inner: AttestationStore): AttestationStore {
  return {
    attestations: {
      async insertConfirmation(slug, rows) {
        refuseSampleTenant(slug, "tenant_store");
        assertSlug(slug);
        assertConfirmation(rows);
        await inner.attestations.insertConfirmation(slug, rows);
      },
      async listBySlug(slug) {
        assertSlug(slug);
        return inner.attestations.listBySlug(slug);
      },
    },
    corrections: {
      async insert(slug, input) {
        refuseSampleTenant(slug, "tenant_store");
        assertSlug(slug);
        assertCorrection(input);
        return inner.corrections.insert(slug, input);
      },
      async listBySlug(slug) {
        assertSlug(slug);
        return inner.corrections.listBySlug(slug);
      },
      async resolve(slug, id, act) {
        assertSlug(slug);
        if (!UUID.test(id)) throw new AttestationStoreError("not_found", "no such correction");
        assertResolution(act);
        return inner.corrections.resolve(slug, id, act);
      },
    },
  };
}

// ------------------------------------------------------------------ files

export function defaultAttestationsRoot(): string {
  const configured = process.env.NORTHLIGHT_FACT_CONFIRM_DIR?.trim();
  if (configured) return configured;
  return join(process.env.NORTHLIGHT_ACCOUNTS_DIR ?? join(process.cwd(), "data/accounts"), "facts");
}

const AttestationLine = z
  .object({
    id: z.string().uuid(),
    confirmationId: z.string().uuid(),
    factsVersion: z.string().regex(SHA256),
    field: z.enum(CONFIRMABLE_FACT_KEYS),
    provenance: z.literal("operator"),
    suggestionShown: z.literal(false),
    suggestionMatch: z.literal("no_suggestion_shown"),
    confirmedValueSha256: z.string().regex(SHA256),
    attestationWording: z.string().min(1),
    actor: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();

const CorrectionReported = z
  .object({
    kind: z.literal("reported"),
    id: z.string().uuid(),
    factsVersion: z.string().regex(SHA256),
    fields: z.array(z.enum(CONFIRMABLE_FACT_KEYS)),
    note: z.string().max(CORRECTION_NOTE_MAX),
    reportedBy: z.string().min(1),
    reportedAt: z.string().datetime(),
  })
  .strict();

const CorrectionResolved = z
  .object({
    kind: z.literal("resolved"),
    id: z.string().uuid(),
    resolvedBy: z.string().min(1),
    resolvedAt: z.string().datetime(),
    resolution: z.enum(CORRECTION_RESOLUTIONS),
    // 0031: a line written before it may carry a legacy Michigan name; it reads as the current name.
    verifiedSource: z.enum(STORED_PRACTICE_AREA_SOURCES).transform(currentPracticeAreaSource).optional(),
  })
  .strict();

const CorrectionLine = z.discriminatedUnion("kind", [CorrectionReported, CorrectionResolved]);

function readLines<T>(file: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): T[] {
  if (!existsSync(file)) return [];
  const out: T[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new AttestationStoreError("corrupt", `unreadable line in ${file}`);
    }
    const result = schema.safeParse(parsed);
    // A ledger line that does not parse is never skipped: a skipped line could
    // be the open correction that holds checkout.
    if (!result.success) throw new AttestationStoreError("corrupt", `a line in ${file} is not this ledger's shape`);
    out.push(result.data);
  }
  return out;
}

function foldCorrections(lines: readonly z.infer<typeof CorrectionLine>[]): FactCorrectionRecord[] {
  const byId = new Map<string, FactCorrectionRecord>();
  for (const line of lines) {
    if (line.kind === "reported") {
      if (byId.has(line.id)) throw new AttestationStoreError("corrupt", "a correction id is reported twice");
      byId.set(line.id, {
        id: line.id,
        factsVersion: line.factsVersion,
        fields: line.fields,
        note: line.note,
        reportedBy: line.reportedBy,
        reportedAt: line.reportedAt,
        resolvedAt: null,
        resolvedBy: null,
        resolution: null,
      });
    } else {
      const open = byId.get(line.id);
      if (!open || open.resolvedAt !== null) throw new AttestationStoreError("corrupt", "a resolution names no open correction");
      byId.set(line.id, {
        ...open,
        resolvedAt: line.resolvedAt,
        resolvedBy: line.resolvedBy,
        resolution: line.resolution,
        ...(line.verifiedSource === undefined ? {} : { verifiedSource: line.verifiedSource }),
      });
    }
  }
  return [...byId.values()];
}

/** The files backend. Node only, one machine, like every files store (ADR-0012 decision 5). */
export function filesAttestationStore(root: string = defaultAttestationsRoot()): AttestationStore {
  const dir = (slug: string) => {
    assertSlug(slug);
    return join(root, slug);
  };
  const attestationsFile = (slug: string) => join(dir(slug), "attestations.jsonl");
  const correctionsFile = (slug: string) => join(dir(slug), "corrections.jsonl");
  const append = (file: string, lines: readonly unknown[]) => {
    mkdirSync(join(file, ".."), { recursive: true });
    // One write for the whole act, so a confirmation lands whole or not at all
    // as far as a reader of complete lines can tell.
    appendFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  };

  return {
    attestations: {
      async insertConfirmation(slug, rows) {
        append(
          attestationsFile(slug),
          rows.map((row) => AttestationLine.parse({ id: randomUUID(), ...row })),
        );
      },
      async listBySlug(slug) {
        return readLines(attestationsFile(slug), AttestationLine);
      },
    },
    corrections: {
      async insert(slug, input) {
        const line = CorrectionReported.parse({ kind: "reported", id: randomUUID(), ...input, fields: [...input.fields] });
        append(correctionsFile(slug), [line]);
        return foldCorrections([line])[0]!;
      },
      async listBySlug(slug) {
        return foldCorrections(readLines(correctionsFile(slug), CorrectionLine));
      },
      async resolve(slug, id, act) {
        const current = foldCorrections(readLines(correctionsFile(slug), CorrectionLine)).find((c) => c.id === id);
        if (!current) throw new AttestationStoreError("not_found", "no such correction for this tenant");
        if (current.resolvedAt !== null) throw new AttestationStoreError("already_resolved", "this correction is already resolved");
        // 0023's rule, held here too: a source only on a report naming practiceArea.
        if (act.verifiedSource !== undefined && !(current.fields as readonly string[]).includes("practiceArea")) {
          throw new AttestationStoreError("invalid", "a verified source belongs only to a report naming practiceArea");
        }
        append(correctionsFile(slug), [CorrectionResolved.parse({ kind: "resolved", id, ...act })]);
        return {
          ...current,
          resolvedAt: act.resolvedAt,
          resolvedBy: act.resolvedBy,
          resolution: act.resolution,
          ...(act.verifiedSource === undefined ? {} : { verifiedSource: act.verifiedSource }),
        };
      },
    },
  };
}

// --------------------------------------------------------------- postgres

function hasMethods<T extends object>(value: unknown, names: readonly (keyof T)[]): value is T {
  return !!value && typeof value === "object" && names.every((n) => typeof (value as Record<PropertyKey, unknown>)[n as PropertyKey] === "function");
}

/** The postgres store, or null while the db provider lacks either table (the fail-closed case above). */
export function postgresAttestationStore(db: object = storeDb()): AttestationStore | null {
  const shaped = db as { factAttestations?: unknown; factCorrections?: unknown };
  const attestations = shaped.factAttestations;
  const corrections = shaped.factCorrections;
  if (!hasMethods<FactAttestationsTable>(attestations, ["insertConfirmation", "listBySlug"])) return null;
  if (!hasMethods<FactCorrectionsTable>(corrections, ["insert", "listBySlug", "resolve"])) return null;
  // The provider reports an unknown or other-tenant id as not_found and a
  // second, different resolution as conflict; the CLI speaks this store's codes.
  const resolve: FactCorrectionsTable["resolve"] = (slug, id, act) =>
    corrections.resolve(slug, id, act).catch((e: unknown) => {
      if (isDbError(e) && e.kind === "not_found") throw new AttestationStoreError("not_found", "no such correction for this tenant");
      if (isDbError(e) && e.kind === "conflict") throw new AttestationStoreError("already_resolved", "this correction is already resolved");
      throw e;
    });
  return { attestations, corrections: { ...corrections, resolve } };
}

/** The guarded store for this backend, or null when postgres has no tables for it yet. */
export function attestationStoreFor(backend: DataBackend = BACKEND): AttestationStore | null {
  const inner = backend === "files" ? filesAttestationStore() : postgresAttestationStore();
  return inner ? guardedAttestationStore(inner) : null;
}

// ------------------------------------------------------------- the acts

export interface ConfirmationInput {
  /** The facts exactly as shown to the owner. */
  readonly facts: Readonly<Record<string, unknown>>;
  /** The version the owner was shown; the caller has checked it is current. */
  readonly factsVersion: string;
  readonly actor: string;
  readonly wording: string;
  readonly now?: Date;
}

/** Builds the rows of one confirmation: one per fact the facts state. */
export function confirmationRows(input: ConfirmationInput, confirmationId: string = randomUUID()): FactAttestationInsert[] {
  const createdAt = (input.now ?? new Date()).toISOString();
  return statedFactKeys(input.facts).map((field) => ({
    confirmationId,
    factsVersion: input.factsVersion,
    field,
    provenance: "operator" as const,
    suggestionShown: false as const,
    suggestionMatch: "no_suggestion_shown" as const,
    confirmedValueSha256: factValueDigest(input.facts[field]),
    attestationWording: input.wording,
    actor: input.actor,
    createdAt,
  }));
}

export async function recordConfirmation(
  slug: string,
  input: ConfirmationInput,
  store: AttestationStore,
): Promise<{ confirmationId: string; rows: FactAttestationInsert[] }> {
  const confirmationId = randomUUID();
  const rows = confirmationRows(input, confirmationId);
  await store.attestations.insertConfirmation(slug, rows);
  return { confirmationId, rows };
}

export interface ConfirmationSummary {
  readonly confirmationId: string;
  readonly factsVersion: string;
  readonly actor: string;
  readonly confirmedAt: string;
}

/**
 * The latest confirmation that covers these facts: same version, and a row
 * for every fact they state whose digest matches the fact's value now. Null
 * when there is none. A confirmation of an older version, or of the same
 * version missing a fact, never counts.
 */
export function currentConfirmation(
  rows: readonly FactAttestationRecord[],
  facts: Readonly<Record<string, unknown>>,
  factsVersion: string,
  /**
   * The keys a confirmation must cover. Defaults to `CONFIRMABLE_FACT_KEYS`;
   * a test passes the release-on set (with practiceArea) to prove a change to
   * a routing-only fact voids a confirmation once it is confirmable.
   */
  keys: readonly string[] = CONFIRMABLE_FACT_KEYS,
): ConfirmationSummary | null {
  const required = keys.filter((key) => isStated(facts[key]));
  if (required.length === 0) return null;
  const groups = new Map<string, FactAttestationRecord[]>();
  for (const row of rows) {
    if (row.factsVersion !== factsVersion) continue;
    const group = groups.get(row.confirmationId) ?? [];
    group.push(row);
    groups.set(row.confirmationId, group);
  }
  let best: ConfirmationSummary | null = null;
  for (const [confirmationId, group] of groups) {
    const byField = new Map<string, FactAttestationRecord>(group.map((r) => [r.field, r]));
    const covers = required.every((key) => byField.get(key)?.confirmedValueSha256 === factValueDigest(facts[key]));
    if (!covers) continue;
    const confirmedAt = group[0]!.createdAt;
    if (!best || confirmedAt > best.confirmedAt) {
      best = { confirmationId, factsVersion, actor: group[0]!.actor, confirmedAt };
    }
  }
  return best;
}

export function openCorrections(rows: readonly FactCorrectionRecord[]): FactCorrectionRecord[] {
  return rows.filter((r) => r.resolvedAt === null);
}
