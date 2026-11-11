import type { SocialStatus } from "@/lib/providers/db/social-connections";

/**
 * Fixed copy for /account/social (issue #179). Nothing here promises a
 * post: posting is the composer's (issue #180). Every line names what the owner's own
 * Facebook settings can undo, so the connection never reads as a handover.
 */

export const SOCIAL_HEADING = "Social accounts";
export const SOCIAL_TITLE = "Social accounts | CustomerReady";

export const SOCIAL_INTRO =
  "Connect the Facebook Page for your business. If that Page has an Instagram professional account linked to it, it connects at the same time. CustomerReady asks Facebook for permission to publish posts to the Page and to Instagram, and to read how those posts do. You stay the admin of both accounts.";

export const SOCIAL_FACEBOOK_LABEL = "Facebook Page";
export const SOCIAL_INSTAGRAM_LABEL = "Instagram";
export const SOCIAL_INSTAGRAM_NONE_LINE = "No Instagram professional account is linked to this Page. Link one in your Page settings, then connect again.";

export const SOCIAL_STATUS_LABEL: Readonly<Record<SocialStatus, string>> = {
  not_connected: "Not connected",
  connected: "Connected",
  reconnect_needed: "Reconnect needed",
  disconnected: "Disconnected",
};

export const SOCIAL_STATUS_LINE: Readonly<Record<SocialStatus, string>> = {
  not_connected: "No Facebook Page is connected yet. Connecting takes about a minute on Facebook's own pages.",
  connected: "Your Page is connected. Nothing is posted until you allow posting on the Social posts page.",
  reconnect_needed: "Facebook no longer accepts the permission you gave. This happens when a password changes, when the Page's admins change, or when the permission is removed in Facebook settings. Connect again to continue.",
  disconnected: "Your Page is no longer connected. Connect again whenever you like.",
};

export const SOCIAL_BUTTON: Readonly<Record<SocialStatus, string | null>> = {
  not_connected: "Connect with Facebook",
  connected: null,
  reconnect_needed: "Connect again",
  disconnected: "Connect with Facebook",
};

export const SOCIAL_DISCONNECT_BUTTON = "Disconnect";
export const SOCIAL_DISCONNECT_NOTE = "Disconnecting removes the permission from CustomerReady right away. To remove it on Facebook's side too, open Business Integrations in your Facebook settings.";
export const FACEBOOK_BUSINESS_INTEGRATIONS_URL = "https://www.facebook.com/settings?tab=business_tools";
export const SOCIAL_SETTINGS_LINK = "Open Facebook's Business Integrations";

export const SOCIAL_CHOOSE_HEADING = "Which Page is your business?";
export const SOCIAL_CHOOSE_INTRO = "You manage more than one Facebook Page. Pick the one for this business. Only that Page and its Instagram account connect.";
export const SOCIAL_CHOOSE_BUTTON = "Connect this Page";
export const SOCIAL_CHOOSE_IG_LINE = "with Instagram @{username}";
export const SOCIAL_CHOOSE_NO_IG_LINE = "no Instagram account linked";

export const SOCIAL_UNAVAILABLE_LINE = "Connecting social accounts is not available right now. Please try again later.";
export const SOCIAL_BACK = "Back to your account";
/** Issue #180: the way to the post composer. */
export const SOCIAL_POSTS_LINK = "Social posts";

export const SOCIAL_MESSAGES: Readonly<Record<string, { readonly tone: "ok" | "error"; readonly line: string }>> = {
  connected: { tone: "ok", line: "Connected. Your accounts are below." },
  choose: { tone: "ok", line: "Pick the Page for this business below." },
  disconnected: { tone: "ok", line: "Disconnected. CustomerReady no longer holds permission for your Page." },
  not_connected: { tone: "error", line: "There was nothing to disconnect." },
  denied: { tone: "error", line: "Facebook did not give CustomerReady permission. Nothing changed. Try again whenever you like." },
  permissions_missing: { tone: "error", line: "Facebook granted some of the permissions but not all of them. Please connect again and allow every item Facebook asks about." },
  no_pages: { tone: "error", line: "Facebook lists no Page you manage. Make sure you are an admin of your business's Page, then try again." },
  page_taken: { tone: "error", line: "That Page is already connected to another CustomerReady account. Nothing changed." },
  choice_expired: { tone: "error", line: "That list of Pages expired. Press Connect with Facebook to get a fresh one." },
  state_mismatch: { tone: "error", line: "That connection attempt did not match this browser. Nothing changed. Please try again." },
  failed: { tone: "error", line: "Facebook did not answer. Nothing changed. Please try again in a minute." },
  unavailable: { tone: "error", line: SOCIAL_UNAVAILABLE_LINE },
  not_configured: { tone: "error", line: SOCIAL_UNAVAILABLE_LINE },
};
