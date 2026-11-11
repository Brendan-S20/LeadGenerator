import type { PostViolation, SocialChannel } from "@/lib/social/post-rules";
import type { PostFailure, PostSource, PostStatus } from "@/lib/social/post-state";
import type { PostingMode } from "@/lib/social/posting-mode";

/**
 * Fixed copy for the post composer and the blog editor (issue #180). Every
 * line here is customer-facing and waits on Brendan's visual and legal gates.
 *
 * `POSTS_CONSENT_WORDING` is the `posts` grant's evidence (INV-1). It is a
 * draft until the compliance officer approves it; any change is a new
 * version for that office. `POSTS_CONSENT_STATUS` flips in the same commit
 * that turns SOCIAL_POSTING_LIVE on, not before.
 */

export const POSTS_CONSENT_STATUS = "draft_pending_compliance" as const;

/** Bumped with any change to the words; a grant on an older version does not authorize posting (INV-14, F1 on PR #189). */
export const POSTS_CONSENT_VERSION = 1;

/** The compliance officer's replacement text of 2026-11-11 (PR #189, Q2), posts wording version 1. */
export const POSTS_CONSENT_WORDING =
  "Let CustomerReady publish posts about my business on the Facebook Page, Instagram account and Google Business Profile I connect. Each post is one I approved or, if I turn on auto-post, one CustomerReady made from my own blog posts, services, products or offers after it passed CustomerReady's checks. A post may carry a photo I added to my site, so I will only add photos I have the right to post there, of people who agreed to be shown. CustomerReady will email me within 48 hours of each post. I can turn this off at any time from my account. Posts already up stay up until I delete them.";

/** The stored evidence: the version tag, then the exact words shown. */
export const POSTS_CONSENT_EVIDENCE = `posts v${POSTS_CONSENT_VERSION}: ${POSTS_CONSENT_WORDING}`;

export const COMPOSER_TITLE = "Social posts | CustomerReady";
export const COMPOSER_HEADING = "Social posts";
export const COMPOSER_INTRO =
  "When you add a blog post, a service, a product or an offer, a draft post appears here for each account you connected. Edit it, then approve it, schedule it or skip it.";

export const CONSENT_HEADING = "Permission to post";
export const CONSENT_ON_LINE = "Posting is on. Turn it off at any time and nothing more is posted.";
export const CONSENT_BUTTON_ON = "Allow posting";
export const CONSENT_BUTTON_OFF = "Turn posting off";
export const CONSENT_CHECKBOX = "I agree to the text above.";

export const MODE_HEADING = "How posts go out";
export const MODE_LABEL: Readonly<Record<PostingMode, string>> = {
  approve: "I approve each post before it goes out",
  auto: "Post automatically",
};
export const MODE_HELP: Readonly<Record<PostingMode, string>> = {
  approve: "Nothing is posted until you press Approve on it.",
  auto: "A draft that passes every check is posted without waiting for you. A draft that fails a check waits here with the reason.",
};
export const MODE_SAVE = "Save choice";
export const MODE_LAST_CHANGED = "Last changed {date}";
export const MODE_NEEDS_CONSENT = "Allow posting first, then you can turn on auto-post.";

export const CHANNEL_LABEL: Readonly<Record<SocialChannel, string>> = { google: "Google", facebook: "Facebook", instagram: "Instagram" };

export const SOURCE_LABEL: Readonly<Record<PostSource, string>> = { blog: "Blog post", service: "Service", product: "Product", promo: "Offer" };

export const STATUS_LABEL: Readonly<Record<PostStatus, string>> = {
  drafted: "Draft",
  approved: "Approved",
  publishing: "Posting",
  published: "Posted",
  failed: "Failed",
  skipped: "Skipped",
};

export const DRAFTS_HEADING = "Waiting for you";
export const DRAFTS_EMPTY = "No drafts right now.";
export const QUEUED_HEADING = "Approved and waiting to post";
export const HISTORY_HEADING = "Post history";
export const HISTORY_EMPTY = "Nothing has been posted yet.";
export const NO_CHANNELS_LINE = "Connect your Facebook Page or Google Business Profile first. Drafts appear here once an account is connected.";
export const CONNECT_LINK = "Connect accounts";
export const BLOG_LINK = "Write a blog post";

export const TEXT_LABEL = "Post text";
export const PHOTO_LABEL = "Photo";
export const PHOTO_NONE = "No photo";
export const SCHEDULE_LABEL = "Post later (optional)";
export const SCHEDULE_HELP = "Leave empty to post at the next run, within about 15 minutes.";
export const BUTTON_SAVE = "Save changes";
export const BUTTON_APPROVE = "Approve";
export const BUTTON_SCHEDULE = "Approve for this time";
export const BUTTON_SKIP = "Skip";
export const BUTTON_RETRY = "Try again";
export const VIEW_POST = "View post";
export const SCHEDULED_FOR = "Scheduled for {date}";
export const AUTO_APPROVED = "Approved by your auto-post setting";
export const INSTAGRAM_PHOTO_LINE = "Instagram needs a photo. Pick one to approve this post.";

export const POST_VIOLATION_LINES: Readonly<Record<PostViolation, string>> = {
  empty: "The post has no text.",
  too_long: "The post is longer than this site allows.",
  photo_required: "Instagram needs a photo.",
  hashtags: "Instagram allows at most 30 hashtags.",
  phone: "Google turns down posts with a phone number in the text. Your profile already shows it.",
  link: "The link must start with https://.",
  phrase: 'The post uses wording we keep off every site, like "best" or "second to none", because nobody can check it.',
  dash: "Use a comma or a period in place of the long dash.",
  rating: "Ratings and review counts can't go in a post.",
  placeholder: "The post still has placeholder text in it.",
  record: "Part of the post, like a free service or a warranty, isn't in your confirmed business details. Take it out, or ask us to add it first.",
  incentive: "A post can't offer anything in return for a review or a rating.",
};

export const POST_FAILURE_LINES: Readonly<Record<PostFailure, string>> = {
  reconnect_needed: "The account no longer accepts posts from CustomerReady. Connect it again, then try again.",
  rejected: "The site turned the post down. Edit it and approve it again.",
  unavailable: "The site did not answer after several tries.",
  rate_limited: "The site asked us to slow down and the post ran out of tries.",
  not_connected: "The account is no longer connected.",
  no_consent: "Posting is turned off. Allow posting, then try again.",
  checks: "The post no longer passes a check. Edit it and approve it again.",
  unrecorded: "This post may have gone out, but our record of it did not save. We are checking it. Please don't post it again.",
  uncertain: "This post may have gone out. Check the account before you post it again. If it isn't there, edit the post and approve it again.",
};

/** Failures the owner may retry as is. `unrecorded` never: it may already be live. */
export const RETRYABLE_FAILURES: readonly PostFailure[] = ["reconnect_needed", "unavailable", "rate_limited", "not_connected", "no_consent"];

export const COMPOSER_MESSAGES: Readonly<Record<string, { readonly tone: "ok" | "error"; readonly line: string }>> = {
  saved: { tone: "ok", line: "Saved. Approve it when it reads right." },
  approved: { tone: "ok", line: "Approved. It posts at the next run." },
  scheduled: { tone: "ok", line: "Approved for the time you picked." },
  skipped: { tone: "ok", line: "Skipped. It will not post." },
  retrying: { tone: "ok", line: "Queued to try again." },
  mode_saved: { tone: "ok", line: "Saved." },
  consent_on: { tone: "ok", line: "Posting is on." },
  consent_off: { tone: "ok", line: "Posting is off. Nothing more will be posted, and auto-post is off." },
  checks: { tone: "error", line: "That post can't be approved yet. The reason is shown on the post." },
  photo: { tone: "error", line: "That photo can't be used. Pick one of your approved photos." },
  schedule: { tone: "error", line: "Pick a time in the future, or leave it empty." },
  consent_needed: { tone: "error", line: MODE_NEEDS_CONSENT },
  consent_box: { tone: "error", line: "Tick the box to agree, then press Allow posting." },
  copy_not_approved: { tone: "error", line: "Posting can't be turned on yet. Please try again later." },
  stale: { tone: "error", line: "The post changed after it was approved. Approve it again." },
  not_found: { tone: "error", line: "That post is no longer here." },
  invalid: { tone: "error", line: "That can't be done to this post now." },
  unavailable: { tone: "error", line: "Social posts are not available right now. Please try again later." },
  failed: { tone: "error", line: "Something went wrong. Nothing changed. Please try again." },
};

// ------------------------------------------------------------------ blog

export const BLOG_TITLE = "Blog | CustomerReady";
export const BLOG_HEADING = "Blog";
export const BLOG_INTRO = "Short posts about your work. Each one gets its own page on your site, and a draft social post for each account you connected.";
export const BLOG_NEW_HEADING = "New blog post";
export const BLOG_EDIT_HEADING = "Edit blog post";
export const BLOG_FIELD_TITLE = "Title";
export const BLOG_FIELD_BODY = "Post";
export const BLOG_FIELD_BODY_HELP = "Leave a blank line between paragraphs.";
export const BLOG_FIELD_PHOTO = "Photo (optional)";
export const BLOG_FIELD_DATE = "Publish date";
export const BLOG_SAVE = "Save post";
export const BLOG_REMOVE = "Remove from site";
export const BLOG_EMPTY = "No blog posts yet.";
export const BLOG_LIVE_FROM = "Shows from {date}";
export const BLOG_VIEW = "Edit";

export const BLOG_MESSAGES: Readonly<Record<string, { readonly tone: "ok" | "error"; readonly line: string }>> = {
  created: { tone: "ok", line: "Saved. Your post is on your site from its publish date." },
  saved: { tone: "ok", line: "Saved." },
  removed: { tone: "ok", line: "Removed from your site." },
  title: { tone: "error", line: "Give the post a title of up to 120 characters." },
  body: { tone: "error", line: "Write the post, up to 10,000 characters." },
  date: { tone: "error", line: "Pick a publish date." },
  photo: { tone: "error", line: "That photo can't be used. Pick one of your approved photos." },
  copy: { tone: "error", line: 'The post uses wording we keep off every site, like "best", a long dash, or a rating. Change it and save again.' },
  not_found: { tone: "error", line: "That post is no longer here." },
  unavailable: { tone: "error", line: "The blog is not available right now. Please try again later." },
};

export const BLOG_SITE_HEADING = "Blog";
export const BLOG_SITE_EMPTY = "No posts yet.";
export const BLOG_SITE_BACK = "All posts";
export const BLOG_SITE_READ = "Read the post";
