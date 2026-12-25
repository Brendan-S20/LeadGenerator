/**
 * New owner-facing lines for the change questions and the per-permission off
 * switches on /account (issue #64). Brendan approved these eight lines exactly
 * as written on 2026-12-24; a change needs a new yes. Every other line on those two sections is reused from
 * `profile-panel.ts`, `manager-copy.ts`, `PROFILE_FIELD_LABEL` or the consent
 * words the owner agreed to. With `GBP_ENABLED` off the changes section is not drawn, but
 * an owner with a permission on still sees it listed with its off switch, and
 * the turned-off line (`owner-controls.ts`).
 */
export const OWNER_CONTROLS_COPY_STATUS = "draft_pending_compliance" as const;

export const CHANGES_HEADING = "Changes waiting for your answer";
export const CHANGES_DISMISS_BUTTON = "Leave Google as it is";
export const CHANGES_SAVED_LINE = "Your answer is saved.";

export const PERMISSIONS_HEADING = "What you have turned on";
export const PERMISSION_OFF_BUTTON = {
  profile_info: "Turn off profile changes",
  site_reviews: "Turn off website reviews",
} as const;
export const PERMISSION_OFF_LINE = {
  profile_info: "Profile changes are turned off.",
  site_reviews: "Website reviews are turned off.",
} as const;

/**
 * Brendan approved these words for the change questions and the turn-on card
 * on 2026-12-24; a change needs a new yes. The shared heading, button and saved
 * line they replace here are unchanged and still used elsewhere.
 */
export const PUT_BACK_LINE = "This was changed on Google. Approve to put back what you confirmed, or leave Google as it is.";
export const PERMISSION_ON_HEADING = "What you can turn on";
export const PERMISSION_ON_BUTTON = {
  profile_info: "Turn on profile changes",
  site_reviews: "Turn on website reviews",
} as const;
export const PERMISSION_ON_LINE = {
  profile_info: "Profile changes are turned on.",
  site_reviews: "Website reviews are turned on.",
} as const;
