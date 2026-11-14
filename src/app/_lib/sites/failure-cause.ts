import type { FailureRecord } from "./store";

/**
 * Why a recorded generation failed: the QA gate, or an exception (a model or
 * provider error, a timeout, a store write). Keyed off `qa`, which only a gate
 * failure carries. On postgres a crash is a `qa_failed` row with `last_error`
 * and no `qa_report` (0004's status CHECK has no crash state), so telling them
 * apart needs no migration and no new status value.
 *
 * A pure module with no server imports, so a client table can read the label.
 */
export type FailureCause = "qa_gate" | "error";

export function failureCauseOf(failure: Pick<FailureRecord, "qa">): FailureCause {
  return failure.qa ? "qa_gate" : "error";
}

/** The lead-in the console prints before a recorded failure's error text. */
export function failureCauseLabel(cause: FailureCause): string {
  return cause === "qa_gate" ? "QA gate failed:" : "Generation error (not a QA failure):";
}
