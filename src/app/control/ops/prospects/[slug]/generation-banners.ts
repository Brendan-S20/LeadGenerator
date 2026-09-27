import { REGENERATE_REFUSALS, type RegenerateRefusal } from "@/app/_lib/sites/regenerate";
import { REBUILT_RESEND_REFUSALS, type RebuiltResendRefusal } from "@/app/_lib/ops/rebuilt-notice-resend";
import { RESEND_REFUSAL_TEXT } from "@/app/control/ops/generation/confirm/copy";
import type { RegenerateDiscardView } from "@/app/_lib/sites/store";

/**
 * The result lines the generation writes land on (`?gen=` from
 * `src/app/_lib/ops/generation-write.ts`), and the line for the last
 * discarded regenerate. Operator-facing only. A `.ts` module so the
 * screenshot script renders the same strings the page does.
 *
 * ADR-0023, consequences: "the result banner shows the spend". Every
 * outcome that built a candidate carries `spent` (dollars to four places, the
 * value `sites.gen_cost_usd` records); every refusal says nothing was spent,
 * because the preflight runs before any model call.
 */

const REFUSED: Readonly<Record<RegenerateRefusal, string>> = {
  not_found: "Refused: there is no prospect record for this slug.",
  no_email_sender:
    "Refused before any model call. This tenant is claimed, and no transactional email sender is configured, so the customer could not be told the site was rebuilt.",
  no_reply_to:
    "Refused before any model call. This tenant is claimed, and NORTHLIGHT_REPLY_TO is not set to a watched inbox, so the customer would have nowhere to answer the rebuild notice.",
  no_recipient: "Refused before any model call. This tenant is claimed, and its account has no email address to send the rebuild notice to.",
  no_site_link: "Refused before any model call. This tenant is claimed, and no site link can be made for the rebuild notice (the preview secret is not set).",
  notice_unapproved: "Refused before any model call. This tenant is claimed, and the rebuild notice wording is not approved by compliance.",
  no_inputs:
    "Refused before any model call. The live version was stored without its inputs, so its theme and presentation cannot be kept for a claimed customer (INV-20).",
  owner_photos_served:
    "Refused before any model call. The live site shows the owner's own photos, and a rebuild would take them down. Carrying them forward is not built yet.",
  pin_refused: "Refused before any model call. The pipeline would not keep the live site's theme and presentation.",
};

const FIXED: Readonly<Record<string, string>> = {
  in_progress: "A regenerate of this site is already running in this process. Nothing new was started and nothing was spent.",
  first_ready: "Nothing was served, so this ran a first generation. It passed the QA gate and is now served.",
  first_pending: "Nothing was served, so this started a first generation. It is still running; reload this page to see it.",
  first_failed: "Nothing was served, so this ran a first generation. It failed the QA gate and the failure is recorded. Fix the cause, then clear it.",
  first_not_found: "Nothing was served and there is no prospect record, so nothing was generated.",
  cleared: "The failed generation was cleared. The tenant is eligible to generate again.",
  nothing_to_clear: "There was no failed generation to clear.",
  not_wired: "Generation controls are not wired for this backend; use the docs/11 runbook SQL.",
  failed:
    "The generation action stopped with an error. The live site, if any, was not changed. If a recorded failure had been cleared first, the operator audit row says so; otherwise nothing was recorded, and a model call may have been spent without a record.",
};

const SPENT = /^\d{1,6}\.\d{4}$/;

/** "$0.45" from the redirect's `spent`, or null when it is absent or not a spend. */
export function spendOf(value: unknown): string | null {
  if (typeof value !== "string" || !SPENT.test(value)) return null;
  return `$${Number(value).toFixed(2)}`;
}

const spendLine = (value: unknown) => {
  const spend = spendOf(value);
  return spend === null ? "The spend was not reported." : `Spent ${spend} on the model call.`;
};

const NOTICE: Readonly<Record<string, string>> = {
  sent: "The customer was emailed that the site was rebuilt.",
  not_claimed: "This tenant is not claimed, so there was no customer to tell.",
  failed:
    "The rebuild notice to the customer did NOT send. The new version stays live. The operator audit row records the failure, and it is listed under needs attention on the dashboard, where it can be sent again without regenerating.",
};

const RESENT: Readonly<Record<string, string>> = {
  sent: "The rebuild notice was sent again to the customer. Nothing was regenerated and nothing was spent.",
  failed: "The rebuild notice did NOT send again. The attempt is recorded, and it stays under needs attention.",
};

export interface GenerationQuery {
  readonly gen?: unknown;
  readonly spent?: unknown;
  readonly notice?: unknown;
}

/** The result line for a `?gen=` redirect, or null for anything this page did not send. */
export function generationBanner(q: GenerationQuery): string | null {
  if (typeof q.gen !== "string") return null;
  const gen = q.gen;
  if (gen === "promoted") {
    const notice = typeof q.notice === "string" ? NOTICE[q.notice] : undefined;
    return [
      "The new version passed the full QA gate and replaced the live site, which stayed up throughout.",
      spendLine(q.spent),
      notice ?? "The rebuild notice outcome was not reported.",
    ].join(" ");
  }
  if (gen === "discarded_qa_failed") {
    return `The new version failed the QA gate and was discarded. The live site was not changed. ${spendLine(q.spent)} The discarded attempt is recorded below.`;
  }
  if (gen === "discarded_stale") {
    return `Another change replaced the live site while the new version was being built, so the new version was discarded and not retried. The live site shows that other change. ${spendLine(q.spent)}`;
  }
  if (gen === "discarded_unchanged") {
    return `The new version came out identical to the live site, so nothing was swapped and no one was told. ${spendLine(q.spent)}`;
  }
  if (gen === "notice_resent") {
    return (typeof q.notice === "string" ? RESENT[q.notice] : undefined) ?? "The re-send outcome was not reported.";
  }
  if (gen.startsWith("notice_refused_")) {
    const reason = gen.slice("notice_refused_".length);
    if (!(REBUILT_RESEND_REFUSALS as readonly string[]).includes(reason)) return null;
    return `The rebuild notice was not sent again: ${RESEND_REFUSAL_TEXT[reason as RebuiltResendRefusal]} Nothing was sent and nothing was recorded.`;
  }
  if (gen.startsWith("refused_")) {
    const reason = gen.slice("refused_".length);
    if (!(REGENERATE_REFUSALS as readonly string[]).includes(reason)) return null;
    return `${REFUSED[reason as RegenerateRefusal]} Nothing was changed and nothing was spent.`;
  }
  return FIXED[gen] ?? null;
}

const DISCARD_REASON: Readonly<Record<string, string>> = {
  qa_failed: "failed the QA gate",
  stale: "went stale (another version was swapped in first)",
  unchanged: "was identical to the live site",
};

/** One line for the last discarded regenerate, from its recorded row or file. */
export function discardLine(view: RegenerateDiscardView): string {
  const why = view.reason ? DISCARD_REASON[view.reason] : "was discarded for a reason this console cannot read";
  const spend = view.costUsd === null ? "spend not recorded" : `spent $${view.costUsd.toFixed(2)}`;
  const took = view.ms === null ? "" : `, ${Math.round(view.ms / 1000)} s`;
  const at = view.at ? ` at ${view.at}` : "";
  const detail = view.detail ? ` (${view.detail})` : "";
  return `Last discarded regenerate${at}: the candidate ${why}${detail}; ${spend}${took}. The live site was not changed.`;
}
