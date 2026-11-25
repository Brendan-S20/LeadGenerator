import type { ConfirmedFactsRecord } from "./record";

/**
 * Phase 1 retrieval for a confirmed-facts record. There is no database yet
 * (this sprint's scope, and Phase 2 in the roadmap), so this holds records in
 * process memory only, keyed by id. No page reads it back: the receipt is
 * public and shows no record (issue #296). A reader belongs behind the
 * operator gate.
 *
 * What this is not: durable, shared across serverless instances, or a home
 * for anything Places-sourced. It holds only the customer's own confirmed
 * values and the attestation ledger built from them, both already-validated
 * `ConfirmedFactsRecord` JSON. Phase 2 replaces this module with a write to
 * `business_facts` and `fact_attestations` inside one transaction, and the
 * pipeline-facing shape does not change when that happens, only where it is
 * read from.
 */

const records = new Map<string, ConfirmedFactsRecord>();

export function saveConfirmedRecord(record: ConfirmedFactsRecord): void {
  records.set(record.id, record);
}

export function getConfirmedRecord(id: string): ConfirmedFactsRecord | null {
  return records.get(id) ?? null;
}

/** Test-only reset, so one test file's writes cannot leak into another's. */
export function clearConfirmedRecordsForTests(): void {
  records.clear();
}
