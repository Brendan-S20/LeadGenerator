/**
 * Issue #69: the words of the review reply feature. Every customer-facing
 * sentence lives here, so the compliance and visual reviews read one file.
 *
 * Brendan approved `REPLY_CONSENT_WORDING` and the `post_failed` line as
 * written on 2026-12-23 (docs/03, same date). `REPLY_CONSENT_STATUS` stays
 * `draft_pending_compliance` until the compliance officer flips it with the
 * launch; while it does, a real grant refuses (`owner.ts`), as the Business
 * Profile connect does (#147).
 */
export const REPLY_CONSENT_STATUS = "draft_pending_compliance" as const;

/**
 * INV-1: the exact words the owner agrees to, stored on the `reviews` grant as
 * its evidence. One class, one box, unticked.
 */
export const REPLY_CONSENT_WORDING =
  "Let CustomerReady draft a reply to each new review on the Google Business Profile I give CustomerReady manager access to. CustomerReady will post a reply on Google, in my business's name, only after I approve its exact words, and will never post a reply I have not approved or replace a reply already on Google. CustomerReady will email me within 48 hours of every reply it posts. I can turn this off at any time from my account.";

export const REPLY_SECTION_TITLE = "Replies to your Google reviews";
export const REPLY_INTRO =
  "We draft a reply to each new Google review. Read it, change anything you like, then approve it. Nothing goes on Google until you do.";
export const REPLY_RULES_LINE =
  "A reply can't promise a refund or a redo, offer a discount, admit fault, or include a phone number, email or address. It uses the reviewer's first name only.";
export const REPLY_UNAVAILABLE_LINE = "Drafted review replies come with the Command plan.";
export const REPLY_HEALTH_LINE =
  "Drafted replies are not offered for health practices. A public reply can confirm that someone is a patient.";
export const REPLY_NOT_CONNECTED_LINE = "Give CustomerReady manager access to your Google Business Profile first. Then turn on drafted replies here.";
export const REPLY_CONSENT_OFF_LINE = "Drafted replies are off. Turn them on to get a draft for each new review.";
export const REPLY_EMPTY_LINE = "No reviews are waiting for a reply.";
export const REPLY_ERROR_LINE = "Your replies can't be shown right now. Try again in a minute.";
export const REPLY_TURN_OFF_LINE = "Turn off drafted replies. Replies already on Google stay there.";

export const REPLY_UNCONFIRMED_LINE =
  "We may have posted your reply to a Google review, but we couldn't confirm it. Please check your Google Business Profile.";
export const REPLY_LAPSED_LINE =
  "Drafted replies were turned off after you approved this, so it wasn't posted. Read it again, then approve it if you still want it posted.";

export const REPLY_RULE_LABELS: Readonly<Record<string, string>> = {
  empty: "The reply is empty.",
  too_long: "The reply is too long. Keep it under 1,000 characters.",
  promise: "Take out the promise or refund.",
  discount: "Take out the discount or offer.",
  admission_of_fault: "Take out the part that admits fault.",
  personal_contact: "Take out the phone number, email, address or job number.",
  reviewer_surname: "Use the reviewer's first name only.",
  dash: "Use a comma or a period in place of the dash.",
  ai_tell: "Reword the marked phrase in plain words.",
  asks_for_review_change: "Don't ask the reviewer to change their review.",
};

export type ReplyMessageCode =
  | "saved"
  | "approved"
  | "posted"
  | "post_failed"
  | "skipped"
  | "rules"
  | "consent_on"
  | "consent_on_again"
  | "consent_off"
  | "consent_box"
  | "unavailable"
  | "not_found"
  | "stale"
  | "already_replied"
  | "edit_refused"
  | "edit_refused_approved"
  | "posting"
  | "failed";

export const REPLY_MESSAGES: Readonly<Record<ReplyMessageCode, { tone: "ok" | "error"; line: string }>> = {
  saved: { tone: "ok", line: "Reply saved. Approve it when it reads right." },
  approved: { tone: "ok", line: "Approved. Nothing has been posted to Google yet." },
  posted: { tone: "ok", line: "Approved and posted to Google." },
  post_failed: { tone: "error", line: "Approved, but we couldn't confirm it posted to Google. Your words are saved, and we'll check and try again. Skip it if you don't want it posted." },
  skipped: { tone: "ok", line: "Skipped. Nothing will be posted for that review." },
  rules: { tone: "error", line: "That reply can't be approved yet. Fix the marked lines first." },
  consent_on: { tone: "ok", line: "Drafted replies are on." },
  consent_on_again: { tone: "ok", line: "Drafted replies are on. If you approved a reply before turning them off and it wasn't posted, you'll need to approve it again." },
  consent_off: { tone: "ok", line: "Drafted replies are off. Nothing more will be drafted or posted." },
  consent_box: { tone: "error", line: "Check the box to turn on drafted replies." },
  unavailable: { tone: "error", line: REPLY_UNAVAILABLE_LINE },
  not_found: { tone: "error", line: "That reply can't be changed. It may already be posted or skipped." },
  already_replied: { tone: "error", line: "Google already shows a reply to that review, so we won't post ours." },
  stale: { tone: "error", line: "That reply changed since this page loaded. Read it again, then approve." },
  edit_refused: { tone: "error", line: "That wasn't saved. A reply needs 2 to 1,000 characters." },
  edit_refused_approved: { tone: "error", line: "That wasn't saved. A reply needs 2 to 1,000 characters. The reply you approved before is unchanged and still approved, so it can still be posted. Skip it if you don't want it posted." },
  posting: { tone: "error", line: "That reply is being posted right now, so it can't be changed. Check back in a few minutes." },
  failed: { tone: "error", line: "That didn't save. Try again in a minute." },
};

export function replyMessage(code: string | undefined): { tone: "ok" | "error"; line: string } | undefined {
  return code && Object.prototype.hasOwnProperty.call(REPLY_MESSAGES, code) ? REPLY_MESSAGES[code as ReplyMessageCode] : undefined;
}
