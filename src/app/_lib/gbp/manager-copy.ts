import { DISCLOSURE_GBP } from "@/lib/render/html";
import type { ManagerDeclineReason } from "./store";

/**
 * The owner-facing words for the Business Profile manager steps on /account
 * (finding 4 on PR #147, PRD 5.2 consent moment one).
 *
 * Status: `draft_pending_compliance`. The consent wording in `consent.ts`,
 * which this section reuses unchanged, is approved. Nothing here renders
 * while `GBP_ENABLED` is false.
 *
 * The two INV-5 sentences are approved copy reused verbatim: the profile
 * clause of the claim page's first pitch paragraph (`CLAIM_PITCH[0]`, sprint
 * gg item 8) and `DISCLOSURE_GBP`. `manager-copy.test.ts` pins both to their
 * sources, so neither can drift here alone.
 */
export const MANAGER_COPY_STATUS = "draft_pending_compliance" as const;

export const MANAGER_HEADING = "Google Business Profile";

/** Verbatim from `CLAIM_PITCH[0]`. */
export const MANAGER_OWNERSHIP_LINE =
  "Your Google Business Profile stays yours the whole time. Any work we do on it, we do as your manager and never as its owner, which is how Google requires anyone who works on your profile to do it.";

export const MANAGER_FREE_LINE = DISCLOSURE_GBP;

/** Google's own sign-in to the profile, and its help page for adding a manager. Links out only; we never open the profile for the owner. */
export const GOOGLE_PROFILE_URL = "https://business.google.com/";
export const GOOGLE_ADD_MANAGER_HELP_URL = "https://support.google.com/business/answer/3403100";

export const MANAGER_STEPS_INTRO = "To let us work on your profile, invite us as a manager from Google.";

/** The steps, in order. `{email}` is filled with the configured manager address. */
export const MANAGER_STEPS: readonly string[] = [
  "Open your Business Profile on Google and sign in with the account that owns it.",
  "Open the profile's settings and find the people who have access.",
  "Add a person, and enter this address: {email}",
  "Choose Manager as the access level. Do not choose Owner. We only accept manager access.",
  "Send the invitation, then come back here and tell us you sent it.",
];

export const MANAGER_OPEN_GOOGLE = "Open my profile on Google";
export const MANAGER_HELP_LINK = "Google's help on adding a manager";
export const MANAGER_EMAIL_LABEL = "The address to invite";
export const MANAGER_CLASSES_LEAD = "Choose what we may do once you invite us. Each one is off until you turn it on.";
export const MANAGER_SENT_BUTTON = "I sent the invitation";

export type OwnerManagerStatus = "not_started" | "invited" | "pending" | "accepted" | "declined" | "removing" | "removed";

export const MANAGER_STATUS_LINE: Readonly<Record<Exclude<OwnerManagerStatus, "not_started" | "declined">, string>> = {
  invited: "Waiting for your invitation. We check for it and will show it here once Google sends it to us.",
  pending: "Your invitation reached us. We are accepting it now.",
  accepted: "CustomerReady is a manager on your Business Profile. You are still its owner.",
  removing: "We are removing our manager access.",
  removed: "CustomerReady is no longer a manager on your Business Profile.",
};

/**
 * Brendan approved these lines and `MANAGER_MESSAGES.plan` on 2026-12-22 (#915).
 * An open invitation while the plan does not allow a connection
 * (`gbpPlanAllows`). `pending` does not say "on hold": an accept may already
 * have landed at Google and not be recorded yet.
 */
export const MANAGER_HELD_LINE: Readonly<Record<"invited" | "pending", string>> = {
  invited: "Your invitation is on hold. Connecting a Google Business Profile is not part of your current plan.",
  pending: "Your invitation reached us. Connecting a Google Business Profile is not part of your current plan.",
};

/**
 * Brendan approved these lines on 2026-12-22 (#915). A `removed` invitation we never recorded as
 * accepted. `cancelled` needs proof we never became a manager: we never saw
 * the invitation at Google. `unproven` (we saw it, and may have tried to
 * accept it) says only where things stand.
 */
export const MANAGER_UNACCEPTED_LINE: Readonly<Record<"cancelled" | "unproven", string>> = {
  cancelled: "Your invitation was cancelled. CustomerReady is not a manager on your Business Profile.",
  unproven: "CustomerReady is not a manager on your Business Profile.",
};

export const MANAGER_DECLINED_LINE: Readonly<Record<ManagerDeclineReason, string>> = {
  not_manager_role: "The invitation asked us to be an owner. We only accept manager access. Please send a new invitation and choose Manager.",
  no_owner: "We could not accept the invitation because the profile showed no owner other than us. Your profile must always have you as its owner. We removed ourselves.",
  location_not_accessible: "We could not open the profile after accepting, so we removed ourselves. Please send a new invitation.",
  account_not_accessible: "We could not open the profile after accepting, so we removed ourselves. Please send a new invitation.",
  account_mismatch: "We could not open the profile after accepting, so we removed ourselves. Please send a new invitation.",
  location_taken: "This profile is already connected to another CustomerReady account, so we did not connect it here.",
};

/** Issue #474: location 2's own section. */
export const MANAGER_SECOND_HEADING = "Your second location on Google";
export const MANAGER_SECOND_LINE = "This is for location 2 only. Use that location's own Business Profile.";

export const MANAGER_UNAVAILABLE_LINE = "This is not available just now. Try again later.";

export const MANAGER_REMOVE_BUTTON = "Remove CustomerReady as manager";
export const MANAGER_CANCEL_BUTTON = "Cancel my invitation";
export const MANAGER_REMOVE_NOTE = "You can take our access away at any time. Your profile stays yours either way.";

/** The `?gbp=` result line after a form post, from fixed copy only. */
export const MANAGER_MESSAGES: Readonly<Record<string, string>> = {
  sent: "Thanks. We will look for your invitation.",
  removed: "Done. We are removing our access.",
  plan: "We did not record your invitation. Connecting a Google Business Profile is not part of your current plan.",
  disabled: "This is not available yet.",
  copy_not_approved: "This is not available yet.",
  already_open: "Your invitation is already on file.",
  other_pending: "Your other location's invitation is still waiting. Send this one after that one is accepted, or cancel it first.",
  bad_location: MANAGER_UNAVAILABLE_LINE,
  not_connected: "There is nothing to remove.",
  unavailable: MANAGER_UNAVAILABLE_LINE,
};
