import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/**
 * Issue #74: the texting lines Twilio and CTIA check, one constant each, so
 * the product's /privacy and /terms (`docs/legal/`), every client site's
 * /privacy and /terms (`./client-pages`) and the campaign drafts in the
 * fill-in guide (sections B5 and B6) say the same thing. `sms-copy.test.ts`
 * finds each one in the two markdown files and on both client pages.
 *
 * The alert limit must match the opt-in checkbox (#68) and the campaign
 * registration. Change all three together.
 */

/** The most alert texts one owner gets in a day (CTIA 5.1.1, message frequency). */
export const MAX_ALERT_TEXTS_PER_DAY = 20;

export const SMS_ALERT_FREQUENCY_LINE = `Up to ${MAX_ALERT_TEXTS_PER_DAY} texts a day.`;

export const SMS_RATES_LINE = "Msg & data rates may apply.";

export const SMS_HELP_STOP_LINE = "Reply HELP for help or STOP to opt out.";

export const SMS_CARRIER_LINE = "Carriers are not liable for delayed or undelivered messages.";

/**
 * The support contact on every texting page, the product's and each client's:
 * the published operator inbox (issue #26), spelled only in its constant.
 */
export const SMS_SUPPORT_EMAIL = CONTACT_INBOX;
