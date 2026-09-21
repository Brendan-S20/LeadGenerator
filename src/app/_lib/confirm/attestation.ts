import type { FactKey } from "./fields";
import type { IdentitySuggestion } from "./places-port";

/**
 * The `fact_attestations` shape, per ADR-0011 and INV-21.
 *
 * One record per confirmed field. It never stores a suggested value, never a
 * diff, never a distance: `suggestionMatch` is a coarse enum and nothing
 * finer, per the compliance officer's ruling of 2026-09-21. The comparison
 * that produces it runs against a live, request-scoped Places response and
 * its input is discarded the moment this record is built.
 */

export type Provenance = "typed" | "adopted_from_suggestion";
export type SuggestionMatch = "matched" | "differed" | "no_suggestion_shown";

export interface FactAttestation {
  readonly field: FactKey;
  readonly provenance: Provenance;
  readonly suggestionShown: boolean;
  readonly suggestionMatch: SuggestionMatch;
  readonly confirmedValueSha256: string;
  readonly attestationWording: string;
  readonly timestamp: string;
  /**
   * No auth session exists yet (Phase 1). The ledger shape in INV-21 names an
   * actor; this field holds that place until real auth lands and is null
   * until then rather than a fabricated value. Pending compliance-officer
   * review together with the wording below.
   */
  readonly actor: string | null;
}

// Wording shown once, above the submit control, and required (via the
// `attest` checkbox) before a submission is accepted. Recorded verbatim on
// every attestation produced by that submission. Pending compliance-officer
// review of the exact copy.
export const ATTESTATION_WORDING = "I confirm these details are correct for my business.";

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeForMatch(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The coarse match outcome and nothing finer. INV-21's guardrail: no edit
 * distance, no character or token diff, no similarity score. Any of those
 * partially encodes the suggested value, which is exactly what this ruling
 * removed.
 */
export function matchOutcome(confirmed: string, suggested: string | undefined): SuggestionMatch {
  if (suggested === undefined) return "no_suggestion_shown";
  return normalizeForMatch(confirmed) === normalizeForMatch(suggested) ? "matched" : "differed";
}

export async function buildAttestation(args: {
  field: FactKey;
  confirmedValue: string;
  provenance: Provenance;
  suggestion: IdentitySuggestion | null;
  now?: Date;
  actor?: string | null;
}): Promise<FactAttestation> {
  const suggestedValue = args.suggestion?.fields[args.field];
  const suggestionShown = suggestedValue !== undefined;
  return {
    field: args.field,
    provenance: args.provenance,
    suggestionShown,
    suggestionMatch: matchOutcome(args.confirmedValue, suggestedValue),
    confirmedValueSha256: await sha256Hex(args.confirmedValue),
    attestationWording: ATTESTATION_WORDING,
    timestamp: (args.now ?? new Date()).toISOString(),
    actor: args.actor ?? null,
  };
}
