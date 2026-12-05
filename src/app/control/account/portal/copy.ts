import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/**
 * Every new word the subscriber portal shows (issue #172), in one module, so
 * the PR's list for legal is this file plus the existing approved constants
 * the portal reuses. Nothing here states a price, a refund, a time window for
 * an export or a term of service: those live where they always did and the
 * portal shows them unchanged.
 */

export const PORTAL_NAV_LABEL = "Your account";
export const SIGNED_IN_AS = (email: string) => `Signed in as ${email}`;
export const SIGN_OUT = "Sign out";
/** The keyboard skip link, the same words the marketing pages and sample sites use (issue #428). */
export const SKIP_TO_CONTENT = "Skip to content";

// Overview
export const OVERVIEW_HEADING = "Overview";
export const SITE_QUESTION = "Is my site live?";
export const WAITING_QUESTION = "Waiting on you";
export const REQUESTS_QUESTION = "Open requests";
export const CHANGES_QUESTION = "Included changes left";
export const PLAN_QUESTION = "Plan";
export const DOMAIN_QUESTION = "Domain";
export const LINKS_HEADING = "Quick links";
export const OPEN_SITE = "Open your site";
export const NEXT_STEP = "Next step";
/** The private share link's text in the portal, in place of the URL with its token. */
export const PORTAL_PRIVATE_LINK_TEXT = "Open your private link";
export const changesLeftLine = (left: number, limit: number, period: string) => `${left} of ${limit} left ${period}`;
export const NO_CHANGES_PLAN = "Site changes come with a plan.";

// My site
export const SITE_HEADING = "My site";

// Requests
export const REQUESTS_HEADING = "Requests";
export const REQUESTS_NO_PLAN = "Change requests open once you have a plan. Questions before then go to Help.";

// Photos
export const PHOTOS_HEADING = "Photos";
export const PHOTOS_HOW = "We ask for your photos with a private upload link we email to you. The link page says how each photo will be used before you send anything.";
export const PHOTOS_ASK = "Want to send photos now? Email us and we will send you a link.";
export const PHOTOS_NO_PLAN = "Photo links are for businesses that have claimed their site.";
export const PHOTOS_EMAIL_SUBJECT = "Photo link request";

// Plan & domain
export const PLAN_HEADING = "Plan & domain";

// Help
export const HELP_HEADING = "Help";
export const CONTACT_HEADING = "Contact us";
export const contactLine = (inbox: string) => `Email us at ${inbox}. Write from the address you sign in with so we can find your account.`;
export const CONTACT_UNAVAILABLE = "Our support inbox is not open yet. Reply to any email we have sent you and it reaches us.";
/** Neutral on purpose (INV-26): the profile sentence's seven days must not read as the site export's window. */
export const EXPORT_HEADING = "What is yours if you leave";
export const EXPORT_HOW = "There is no download button yet. Email us and we will send your export.";
export const EXPORT_EMAIL_SUBJECT = "Export request";
export const EXPORT_BUTTON = "Request an export";
export const CANCEL_HEADING = "Cancel your plan";
export const CANCEL_WHERE = "You can cancel any time from Plan & domain.";
export const CANCEL_GO = "Go to cancel";
export const CANCEL_NO_PLAN = "You have no plan to cancel.";
export const LEGAL_HEADING = "Terms and privacy";
export const TERMS_LINK = "Terms of service";
export const PRIVACY_LINK = "Privacy policy";

/** A mailto with a subject and nothing else: no account detail rides in the URL. */
export function mailto(inbox: string, subject: string): string {
  return `mailto:${inbox}?subject=${encodeURIComponent(subject)}`;
}

export { CONTACT_INBOX };
