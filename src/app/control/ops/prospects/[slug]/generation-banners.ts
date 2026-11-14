import { REGENERATE_REFUSALS, type RegenerateRefusal } from "@/app/_lib/sites/regenerate";
import { REBUILT_RESEND_REFUSALS, type RebuiltResendRefusal } from "@/app/_lib/ops/rebuilt-notice-resend";
import { RESEND_REFUSAL_TEXT } from "@/app/control/ops/generation/confirm/copy";
import type { RegenerateDiscardView } from "@/app/_lib/sites/store";
import type { RegenerateDiscardReason } from "@/lib/providers/db/types";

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
  variants_unreadable:
    "Refused before any model call. A photo the owner sent is on the live site, and its stored copy cannot be read now, so it could not be carried into the new version (ruling B1). Try again when storage answers.",
  unrequested_removal:
    "Refused before any model call. A photo the owner sent is on the live site, and its record is neither approved nor withdrawn, so the new version would take it down without the owner asking (ruling B1).",
  owner_photo_below_floor:
    "Refused before any model call. The before and after pair the owner sent is on the live site, and it is now under the size floor for that frame, so no rebuild could draw it and it would come down without the owner asking (ruling B1). The live site keeps it.",
  owner_ledger_pending:
    "Refused before any model call. The photo promote that put the live version up has not written its action_log rows yet. Re-run the photos promote for this slug first, then regenerate.",
  pin_refused: "Refused before any model call. The pipeline would not keep the live site's theme and presentation.",
  facts_unconfirmed:
    "Refused before any model call. This tenant has paid, and the owner has not confirmed the facts on record now. Ask the owner to confirm them on the account page, then regenerate (KK6-F5).",
  owner_photo_change_pending:
    "Refused before any model call. A photo the owner sent is on the live site and the owner asked for it to come down. Run the photos promote for this slug first so the takedown lands, then build the draft again. A draft never carries a takedown.",
  facts_confirm_unavailable:
    "Refused before any model call. This tenant has paid, and its subscription or fact confirmations could not be read, so the facts cannot be shown to be confirmed (KK6-F5). Try again when the store answers.",
  fixture_replay_unchanged:
    "Refused: this regenerate ran on the fixture replay channel, which serves the recorded demo fixture's copy for every tenant, and it came out identical to the live site. Replay cannot change copy or brand, so regenerating again here will not fix wrong names or text on the live site. Set ANTHROPIC_API_KEY, MODEL_PLAN and MODEL_WRITE so regenerate uses the live model, then regenerate. The live site was not changed and no one was told. The discarded attempt is recorded below.",
};

const FIXED: Readonly<Record<string, string>> = {
  in_progress: "A regenerate of this site is already running in this process. Nothing new was started and nothing was spent.",
  first_ready: "Nothing was served, so this ran a first generation. It passed the QA gate and is now served.",
  first_pending: "Nothing was served, so this started a first generation. It is still running; reload this page to see it.",
  first_failed: "Nothing was served, so this ran a first generation. It failed the QA gate and the failure is recorded. Fix the cause, then clear it.",
  first_errored:
    "Nothing was served, so this ran a first generation. It stopped with an error, not a QA gate failure: a model or provider call, or another step, threw. The error is recorded on the prospect record below. Fix the cause, then clear it.",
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

const TAKEDOWN: Readonly<Record<string, string>> = {
  sent: "A photo the owner asked to take down came off in the swap; it is logged on its grant and the owner was emailed that it is off.",
  unsent:
    "A photo the owner asked to take down came off in the swap and is logged on its grant, but the removal email did NOT send. The row stays unnotified for the 36-hour alert; re-run the photos promote for this slug to send it.",
  unlogged:
    "A photo the owner asked to take down came off in the swap, but its action_log row did NOT write. Re-run the photos promote for this slug: it writes the row and sends the removal email. Until then it is listed under needs attention on the dashboard, and the next regenerate refuses.",
};

/** A small count from the redirect, or null. */
function countOf(value: unknown): number | null {
  return typeof value === "string" && /^\d{1,2}$/.test(value) ? Number(value) : null;
}

export interface GenerationQuery {
  readonly gen?: unknown;
  readonly spent?: unknown;
  readonly notice?: unknown;
  /** How many owner photos the swapped version carried. */
  readonly kept?: unknown;
  /** How a requested takedown in the swap finished: sent, unsent or unlogged. */
  readonly takedown?: unknown;
}

/** The result line for a `?gen=` redirect, or null for anything this page did not send. */
export function generationBanner(q: GenerationQuery): string | null {
  if (typeof q.gen !== "string") return null;
  const gen = q.gen;
  if (gen === "promoted") {
    const notice = typeof q.notice === "string" ? NOTICE[q.notice] : undefined;
    const kept = countOf(q.kept);
    const takedown = typeof q.takedown === "string" ? TAKEDOWN[q.takedown] : undefined;
    return [
      "The new version passed the full QA gate and replaced the live site, which stayed up throughout.",
      spendLine(q.spent),
      ...(kept === null ? [] : [`It carries the ${kept} owner photo${kept === 1 ? "" : "s"} the live site showed.`]),
      ...(takedown ? [takedown] : []),
      notice ?? "The rebuild notice outcome was not reported.",
    ].join(" ");
  }
  if (gen === "drafted") {
    const kept = countOf(q.kept);
    return [
      "The facts edit draft passed the full QA gate and was saved as an unpublished version. The live site was not changed and still serves the last version the owner confirmed.",
      spendLine(q.spent),
      ...(kept === null ? [] : [`It carries the ${kept} owner photo${kept === 1 ? "" : "s"} the live site showed.`]),
      "The owner's account page now asks them to confirm the new facts. When they confirm, the draft replaces the live site.",
    ].join(" ");
  }
  if (gen === "discarded_qa_failed") {
    return `The new version failed the QA gate and was discarded. The live site was not changed. ${spendLine(q.spent)} The discarded attempt is recorded below.`;
  }
  if (gen === "discarded_owner_photo_unplaceable") {
    return `The new version has no place for a photo the owner sent that is on the live site, and the owner did not ask for it to come down, so the new version was discarded (ruling B1). The live site was not changed and still shows the photo. ${spendLine(q.spent)} The discarded attempt is recorded below.`;
  }
  if (gen === "discarded_owner_photo_below_floor") {
    return `A photo the owner sent that is on the live site is under the size floor of the place the new version would draw it, and the owner did not ask for it to come down, so the new version was discarded (ruling B1). The live site was not changed and still shows the photo. ${spendLine(q.spent)} The discarded attempt, naming the photo and the floor, is recorded below.`;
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
    // Built, then refused (#114): its own line says what was recorded.
    if (reason === "fixture_replay_unchanged") return REFUSED[reason];
    return `${REFUSED[reason as RegenerateRefusal]} Nothing was changed and nothing was spent.`;
  }
  return FIXED[gen] ?? null;
}

/**
 * Typed over the db provider's closed list (`REGENERATE_DISCARD_REASONS`), so a
 * reason added there fails the typecheck until it has a line here.
 */
const DISCARD_REASON: Readonly<Record<RegenerateDiscardReason, string>> = {
  qa_failed: "failed the QA gate",
  stale: "went stale (another version was swapped in first)",
  unchanged: "was identical to the live site",
  owner_photo_unplaceable:
    "had no place for a photo the owner sent that is on the live site, and the owner did not ask for it to come down (ruling B1), so the live site keeps the photo",
  owner_photo_below_floor:
    "would have dropped a photo the owner sent that is on the live site, because it is under the size floor of the place the candidate would draw it, and the owner did not ask for it to come down (ruling B1), so the live site keeps the photo",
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
