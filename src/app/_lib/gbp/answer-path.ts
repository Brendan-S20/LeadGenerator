import type { OwnerDriftOutcome } from "./drift-owner";

/**
 * Where /account goes after the owner answers a change question. A plan that
 * moved has its own approved line on the proposed-changes panel.
 */
export function answerPath(status: OwnerDriftOutcome["status"], reason?: string): string {
  // The question it came back from can say the change is unconfirmed.
  if (status === "lost_answer") return "/account?tab=site&gbp_q=checking#gbp-changes";
  if (status === "approved" || status === "approved_unlogged" || status === "dismissed") return "/account?tab=site&gbp_q=saved#gbp-changes";
  if (status === "plan_moved") return "/account?tab=site&gbp_sync=moved#gbp-sync";
  // Already answered, or Google is off: show the page as it is. So too while a
  // write is open: the screen shows what is true of it.
  if (status === "not_open" || status === "disabled" || reason === "unsettled_write") return "/account?tab=site#gbp-changes";
  return "/account?tab=site&gbp_q=failed#gbp-changes";
}
