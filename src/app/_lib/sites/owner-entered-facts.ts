import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import {
  OWNER_ENTERED_FACT_FIELDS,
  type OwnerEnteredFactField,
  type OwnerEnteredFactInsert,
  type OwnerEnteredFactRow,
  type OwnerEnteredFactsTable,
} from "@/lib/providers/db/types";
import { defaultAttestationsRoot, factValueDigest } from "./attestations";

/**
 * Issue #227: the audit row for an address the owner typed on /account.
 *
 * One row per field the owner saved (the street, and the city or ZIP only
 * when the record had none), provenance `typed`, naming the signed-in
 * account, the wording shown beside the field, and the sha256 of the value.
 * Never the value: the value lives on the tenant's record (`business_facts`),
 * and the digest is tamper evidence for it. Append-only in both backends.
 *
 * This is 0001's own `fact_attestations` row shape (no `facts_version`, no
 * `confirmation_id`), so no migration: postgres writes the existing table,
 * and the confirm step's reads never see these rows (they read versioned rows
 * only). A row here says the owner supplied the value; it is not a
 * confirmation of the site's facts, and nothing reads it as one.
 *
 * Backends (ADR-0017; `DATA_BACKEND` read once, at module load):
 *   - files: `<root>/<slug>/owner-entered.jsonl` beside the confirm step's
 *     ledgers (`defaultAttestationsRoot`).
 *   - postgres: `Db.ownerEnteredFacts`. When the provider lacks it, postgres
 *     FAILS CLOSED: `ownerEnteredStoreFor` returns null and the save refuses
 *     before any fact is written.
 */

const BACKEND = selectDataBackend();
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const SHA256 = /^[0-9a-f]{64}$/;

export type { OwnerEnteredFactField, OwnerEnteredFactInsert, OwnerEnteredFactRow };

export interface OwnerEnteredStore {
  insert(slug: string, rows: readonly OwnerEnteredFactInsert[]): Promise<void>;
  listBySlug(slug: string): Promise<OwnerEnteredFactRow[]>;
}

export class OwnerEnteredStoreError extends Error {
  readonly code: "invalid" | "corrupt";
  constructor(code: OwnerEnteredStoreError["code"], message: string) {
    super(message);
    this.name = "OwnerEnteredStoreError";
    this.code = code;
  }
}

const Line = z
  .object({
    id: z.string().uuid(),
    field: z.enum(OWNER_ENTERED_FACT_FIELDS),
    provenance: z.literal("typed"),
    suggestionShown: z.literal(false),
    suggestionMatch: z.literal("no_suggestion_shown"),
    confirmedValueSha256: z.string().regex(SHA256),
    attestationWording: z.string().min(1),
    actor: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();

function assertSlug(slug: string): void {
  if (!SLUG.test(slug)) throw new OwnerEnteredStoreError("invalid", "not a tenant slug");
}

function assertRows(rows: readonly OwnerEnteredFactInsert[]): void {
  if (rows.length === 0) throw new OwnerEnteredStoreError("invalid", "a save names at least one field");
  const first = rows[0]!;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!(OWNER_ENTERED_FACT_FIELDS as readonly string[]).includes(row.field)) throw new OwnerEnteredStoreError("invalid", "not an owner-entered field");
    if (seen.has(row.field)) throw new OwnerEnteredStoreError("invalid", "a field appears twice in one save");
    seen.add(row.field);
    if (row.provenance !== "typed" || row.suggestionShown !== false || row.suggestionMatch !== "no_suggestion_shown") {
      throw new OwnerEnteredStoreError("invalid", "this path records typed provenance and no suggestion");
    }
    if (!SHA256.test(row.confirmedValueSha256)) throw new OwnerEnteredStoreError("invalid", "not a sha256");
    if (row.attestationWording.trim() === "" || row.actor.trim() === "") throw new OwnerEnteredStoreError("invalid", "blank wording or actor");
    if (row.actor !== first.actor || row.createdAt !== first.createdAt || row.attestationWording !== first.attestationWording) {
      throw new OwnerEnteredStoreError("invalid", "one save has one actor, time and wording");
    }
    if (Number.isNaN(Date.parse(row.createdAt))) throw new OwnerEnteredStoreError("invalid", "createdAt is not a time");
  }
}

/** Validation and the SG1 refusal in front of either backend. */
export function guardedOwnerEnteredStore(inner: OwnerEnteredStore): OwnerEnteredStore {
  return {
    async insert(slug, rows) {
      refuseSampleTenant(slug, "tenant_store");
      assertSlug(slug);
      assertRows(rows);
      await inner.insert(slug, rows);
    },
    async listBySlug(slug) {
      assertSlug(slug);
      return inner.listBySlug(slug);
    },
  };
}

/** The files backend: one append-only JSON lines file per tenant. */
export function filesOwnerEnteredStore(root: string = defaultAttestationsRoot()): OwnerEnteredStore {
  const file = (slug: string) => {
    assertSlug(slug);
    return join(root, slug, "owner-entered.jsonl");
  };
  return {
    async insert(slug, rows) {
      const target = file(slug);
      mkdirSync(join(target, ".."), { recursive: true });
      const lines = rows.map((row) => JSON.stringify(Line.parse({ id: randomUUID(), ...row })));
      // One write for the whole save.
      appendFileSync(target, lines.join("\n") + "\n", "utf8");
    },
    async listBySlug(slug) {
      const target = file(slug);
      if (!existsSync(target)) return [];
      const out: OwnerEnteredFactRow[] = [];
      for (const raw of readFileSync(target, "utf8").split("\n")) {
        if (raw.trim() === "") continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new OwnerEnteredStoreError("corrupt", "unreadable line in the owner-entered ledger");
        }
        const result = Line.safeParse(parsed);
        if (!result.success) throw new OwnerEnteredStoreError("corrupt", "a line is not this ledger's shape");
        out.push(result.data);
      }
      return out;
    },
  };
}

function isTable(value: unknown): value is OwnerEnteredFactsTable {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>).insert === "function" &&
    typeof (value as Record<string, unknown>).listBySlug === "function"
  );
}

/** The postgres store, or null while the db provider lacks the table (fail closed). */
export function postgresOwnerEnteredStore(db: object = storeDb()): OwnerEnteredStore | null {
  const table = (db as { ownerEnteredFacts?: unknown }).ownerEnteredFacts;
  return isTable(table) ? table : null;
}

/** The guarded store for this backend, or null when postgres has none. */
export function ownerEnteredStoreFor(backend: DataBackend = BACKEND): OwnerEnteredStore | null {
  const inner = backend === "files" ? filesOwnerEnteredStore() : postgresOwnerEnteredStore();
  return inner ? guardedOwnerEnteredStore(inner) : null;
}

/** The rows of one save: one per field, the same actor, time and wording. */
export function ownerEnteredRows(
  values: Partial<Record<OwnerEnteredFactField, string>>,
  input: { readonly actor: string; readonly wording: string; readonly now: Date },
): OwnerEnteredFactInsert[] {
  const createdAt = input.now.toISOString();
  return OWNER_ENTERED_FACT_FIELDS.filter((field) => typeof values[field] === "string").map((field) => ({
    field,
    provenance: "typed" as const,
    suggestionShown: false as const,
    suggestionMatch: "no_suggestion_shown" as const,
    confirmedValueSha256: factValueDigest(values[field]),
    attestationWording: input.wording,
    actor: input.actor,
    createdAt,
  }));
}
