import type { Db } from "@/lib/providers/db/types";
import type { BusinessFacts } from "@/lib/schemas/site";
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/app/_lib/billing/state";
import { defaultStoreRoot, loadSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { storeDb, type DataBackend } from "@/app/_lib/data-backend";
import {
  currentConfirmation,
  defaultAttestationsRoot,
  filesAttestationStore,
  postgresAttestationStore,
  type FactAttestationRecord,
} from "@/app/_lib/sites/attestations";
import { isPaidState } from "@/app/_lib/sites/facts-confirmed";
import * as files from "@/app/_lib/sites/files";
import { factsDigest } from "@/app/_lib/sites/inputs";
import * as pg from "@/app/_lib/sites/postgres";
import { defaultRoots, type ServedSite, type StoreRoots } from "@/app/_lib/sites/store";

/**
 * KK23-F5a (docs/03, "Ruling 2026-09-30 (sprint kk23)", KK6-F5): before
 * FACT_CONFIRM_STEP_ENABLED flips, count the tenants in a paid state
 * (active, past_due, canceled) that hold no confirmation of their served
 * version's facts version. Counts only; the flip commit's journal records
 * them.
 *
 * "Confirmed" is the test `paidFactsRefusal` (`src/app/_lib/sites/
 * facts-confirmed.ts`) applies: `currentConfirmation` over the tenant's
 * attestation rows, for the facts on record, whose digest must be the served
 * version's `inputs.factsSha256`. A paid tenant whose record no longer
 * matches its served version, or whose served version has no stored inputs,
 * cannot be checked that way and is counted by itself, never as confirmed.
 *
 * READ ONLY, by construction: `listProspectSlugs`, the subscription state,
 * `loadProspect`, `readServedSite` and `attestations.listBySlug`. Each is a
 * select (postgres) or a file read (files). It never touches the report
 * table (KK22-T1). It writes nothing, anywhere.
 *
 * PRINTS counts and error class names only. Never a slug, tenant id, name,
 * address, confirmation id or any copy.
 */

export interface FactsConfirmAuditSource {
  readonly backend: DataBackend;
  listSlugs(): Promise<string[]>;
  subscriptionState(slug: string): Promise<SubscriptionState>;
  facts(slug: string): Promise<BusinessFacts | null>;
  served(slug: string): Promise<ServedSite | null>;
  /** Null when this backend cannot read attestations. */
  attestations(slug: string): Promise<FactAttestationRecord[] | null>;
}

export function filesFactsAuditSource(
  roots: StoreRoots = defaultRoots(),
  subscriptions: StoreRoot = defaultStoreRoot(),
  attestationsRoot: string = defaultAttestationsRoot(),
): FactsConfirmAuditSource {
  const store = filesAttestationStore(attestationsRoot);
  return {
    backend: "files",
    listSlugs: async () => files.listProspectSlugs(roots),
    subscriptionState: async (slug) => (await loadSubscription(slug, subscriptions)).state,
    facts: async (slug) => files.loadProspect(slug, roots)?.facts ?? null,
    served: async (slug) => files.readServedSite(slug, roots),
    attestations: (slug) => store.attestations.listBySlug(slug),
  };
}

/** `db` is resolved on first use, so a files run never needs a key. */
export function postgresFactsAuditSource(dbOf: () => Db = storeDb): FactsConfirmAuditSource {
  let db: Db | null = null;
  const get = (): Db => (db ??= dbOf());
  return {
    backend: "postgres",
    listSlugs: () => pg.listProspectSlugs(get()),
    subscriptionState: async (slug) => (await get().subscriptions.getBySlug(slug))?.state ?? "none",
    facts: async (slug) => (await pg.loadProspect(get(), slug))?.facts ?? null,
    served: (slug) => pg.readServedSite(get(), slug),
    attestations: async (slug) => {
      const store = postgresAttestationStore(get());
      return store ? store.attestations.listBySlug(slug) : null;
    },
  };
}

export function factsAuditSourceFor(backend: DataBackend): FactsConfirmAuditSource {
  return backend === "files" ? filesFactsAuditSource() : postgresFactsAuditSource();
}

const ERROR_LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** An error's class name, never its message (the message can carry a slug). */
export function errorClass(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  return ERROR_LABEL.test(err.name) ? err.name : "Error";
}

export interface FactsConfirmAuditReport {
  readonly backend: DataBackend;
  readonly tenants: number;
  readonly byState: Readonly<Record<SubscriptionState, number>>;
  readonly paid: {
    readonly confirmed: number;
    readonly unconfirmed: number;
    readonly noServedVersion: number;
    /** Served, but stored without inputs: its facts version cannot be read. */
    readonly servedWithoutInputs: number;
    /** The record's facts are not the served version's: the served version cannot be checked against them. */
    readonly recordDiffersFromServed: number;
  };
  /** Tenants whose reads threw, or whose attestations cannot be read here, by class. */
  readonly errors: Readonly<Record<string, number>>;
}

export async function runFactsConfirmAudit(source: FactsConfirmAuditSource): Promise<FactsConfirmAuditReport> {
  const slugs = await source.listSlugs();
  const byState = Object.fromEntries(SUBSCRIPTION_STATES.map((s) => [s, 0])) as Record<SubscriptionState, number>;
  const paid = { confirmed: 0, unconfirmed: 0, noServedVersion: 0, servedWithoutInputs: 0, recordDiffersFromServed: 0 };
  const errors: Record<string, number> = {};
  const fail = (k: string) => {
    errors[k] = (errors[k] ?? 0) + 1;
  };

  for (const slug of slugs) {
    let state: SubscriptionState;
    try {
      state = await source.subscriptionState(slug);
    } catch (err) {
      fail(errorClass(err));
      continue;
    }
    byState[state] += 1;
    if (!isPaidState(state)) continue;
    try {
      const served = await source.served(slug);
      if (!served) {
        paid.noServedVersion += 1;
        continue;
      }
      if (!served.inputs) {
        paid.servedWithoutInputs += 1;
        continue;
      }
      const facts = await source.facts(slug);
      if (!facts || factsDigest(facts) !== served.inputs.factsSha256) {
        paid.recordDiffersFromServed += 1;
        continue;
      }
      const rows = await source.attestations(slug);
      if (rows === null) {
        fail("attestations_unavailable");
        continue;
      }
      if (currentConfirmation(rows, facts, served.inputs.factsSha256)) paid.confirmed += 1;
      else paid.unconfirmed += 1;
    } catch (err) {
      fail(errorClass(err));
    }
  }
  return { backend: source.backend, tenants: slugs.length, byState, paid, errors };
}

const sum = (r: Readonly<Record<string, number>>) => Object.values(r).reduce((a, b) => a + b, 0);

export function formatFactsAudit(report: FactsConfirmAuditReport): string[] {
  const pad = (label: string, value: number | string) => `${label.padEnd(52)}${value}`;
  const out = [pad("backend", report.backend), pad("tenants listed", report.tenants), "tenants per subscription state:"];
  for (const s of SUBSCRIPTION_STATES) out.push(pad(`  ${s}`, report.byState[s]));
  out.push(
    "paid tenants (active, past_due, canceled):",
    pad("  with a confirmation of the served facts version", report.paid.confirmed),
    pad("  without one", report.paid.unconfirmed),
    pad("  with no served version", report.paid.noServedVersion),
    pad("  served version stored without inputs", report.paid.servedWithoutInputs),
    pad("  record facts differ from the served version", report.paid.recordDiffersFromServed),
    pad("errors", sum(report.errors)),
  );
  for (const [k, n] of Object.entries(report.errors).sort(([a], [b]) => a.localeCompare(b))) out.push(pad(`  ${k}`, n));
  return out;
}

export interface FactsAuditCliIo {
  out(line: string): void;
  err(line: string): void;
}

/** Exit codes: 0 read; 2 an argument was given (it takes none); 3 refused (DATA_BACKEND unset or not a backend, or the store unreadable). */
export async function runFactsConfirmAuditCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: FactsAuditCliIo,
  deps: { readonly source?: (backend: DataBackend) => FactsConfirmAuditSource } = {},
): Promise<number> {
  const raw = env.DATA_BACKEND?.trim() ?? "";
  io.out(`facts-confirm-audit, read only. DATA_BACKEND read: ${raw === "" ? "(not set)" : raw === "files" || raw === "postgres" ? raw : "(not a backend)"}`);
  if (raw !== "files" && raw !== "postgres") {
    io.err("refused: set DATA_BACKEND to files or postgres; this audit never guesses which store is the truth.");
    return 3;
  }
  if (argv.length > 0) {
    io.err("usage: DATA_BACKEND=files|postgres facts-confirm-audit (no arguments)");
    return 2;
  }
  let report: FactsConfirmAuditReport;
  try {
    report = await runFactsConfirmAudit((deps.source ?? factsAuditSourceFor)(raw));
  } catch (err) {
    io.err(`refused: the store could not be read (${errorClass(err)}).`);
    return 3;
  }
  for (const line of formatFactsAudit(report)) io.out(line);
  return 0;
}
