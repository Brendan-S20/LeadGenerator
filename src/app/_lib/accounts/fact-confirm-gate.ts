import type { ConfirmableFactKey } from "@/app/_lib/sites/attestations";
import type { FactsErrorCode } from "./fact-confirm-copy";

/**
 * The confirm step's state (L10-kk2), as types and two pure functions, with no
 * store behind them, so the account page's pure view can decide whether the
 * plan buttons render without importing anything that reads a store. The
 * reads live in `./fact-confirm.ts`.
 */

export interface FactRow {
  readonly key: ConfirmableFactKey;
  readonly label: string;
  /** The value as display lines; a list fact is one line per item. */
  readonly lines: readonly string[];
}

export type FactsUnavailableReason =
  | "no_facts"
  | "store_unavailable"
  | "read_failed"
  | "no_site"
  | "site_without_inputs"
  | "site_out_of_date"
  /** KK28-N1: the recorded name carries a licensed title (CPA, enrolled agent, ...) no licence on record names. */
  | "licensed_title_in_name";

export type FactsGate =
  | { readonly kind: "off" }
  | { readonly kind: "unavailable"; readonly reason: FactsUnavailableReason }
  | { readonly kind: "held"; readonly factsVersion: string; readonly reportedAt: string }
  /** `factsUnchanged`: a draft whose facts are the very facts the live site states (issue #520 rebuild), not an edit. */
  | { readonly kind: "needs_confirmation"; readonly factsVersion: string; readonly rows: readonly FactRow[]; readonly draft?: true; readonly factsUnchanged?: true }
  | {
      readonly kind: "confirmed";
      readonly factsVersion: string;
      readonly confirmedAt: string;
      readonly rows: readonly FactRow[];
      /**
       * ADR-0041: the facts are a paid tenant's edit and a current unpublished
       * draft was built from them. The live site still serves the last
       * confirmed build until a confirmation promotes the draft.
       */
      readonly draft?: true;
      /** Issue #520 rebuild draft: the facts are the ones the live site already states. Set only with `draft`. */
      readonly factsUnchanged?: true;
    };

/** ADR-0041: true when the step is checking the facts of an unpublished draft, not of the live site. */
export function draftPending(gate: FactsGate): boolean {
  return (gate.kind === "needs_confirmation" || gate.kind === "confirmed") && gate.draft === true;
}

/** Whether a plan may be chosen: the flag is off, or the current facts are confirmed. */
export function checkoutAllowed(gate: FactsGate): boolean {
  return gate.kind === "off" || gate.kind === "confirmed";
}

/** The refusal code for checkout, or null when a plan may be chosen. */
export function checkoutRefusal(gate: FactsGate): FactsErrorCode | null {
  switch (gate.kind) {
    case "off":
    case "confirmed":
      return null;
    case "held":
      return "facts_held";
    case "needs_confirmation":
      return "facts_unconfirmed";
    case "unavailable":
      return "facts_unavailable";
  }
}
