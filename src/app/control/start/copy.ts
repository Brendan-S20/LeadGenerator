/**
 * The /start form's words. Plain, short, phone first. A person reads the
 * request and replies by email within 2 business days (Brendan, 2026-12-26).
 * No link and no preview promise (docs/03 ruling kk F1, R1 and R2: what is sent, and the privacy
 * link, beside the button, before submission). ADR-0032 decision 7.
 */

import { START_FORM_LIVE } from "@/app/_lib/intake/flag";

/**
 * Issue #53: the eyebrow, lead and page title are keyed on `START_FORM_LIVE`,
 * so the form never says "waitlist" once it is the real way in, and never says
 * "we build your site" while it is not.
 */
export const START_EYEBROW = START_FORM_LIVE ? "Get your site started" : "Join the waitlist";
export const START_HEADING = "Tell us about your business";
export const START_LEAD = START_FORM_LIVE
  ? "We build your site from these answers. A person reads them and replies by email within 2 business days. Sending this is free."
  : "We are not building sites yet. When we are, we build yours from these answers. A person reads them and replies by email. Sending this is free.";
/**
 * Issue #153: the title is in the RSC payload even while the page 404s, so it
 * names the form's heading in every state and never says waitlist.
 */
export const START_TITLE = `${START_HEADING} | CustomerReady`;

export const START_SECTIONS = {
  business: "Your business",
  reach: "How customers reach you",
  area: "Where you work",
  work: "What you do",
  extra: "Anything else",
} as const;

export const START_LABELS = {
  businessName: "Business name",
  // Issue #240 (Product review on PR #241): any local business can pick, so the label names no trade.
  trade: "Type of business",
  tradePlaceholder: "Pick one",
  // Issue #240: the label is OTHER_TRADE.label in src/app/_lib/intake/schema.ts.
  tradeDescription: "What does your business do?",
  website: "Current website (optional)",
  ownerName: "Your name",
  email: "Email",
  phone: "Business phone",
  acceptsTexts: "This number takes texts, and a person answers them.",
  city: "Main city",
  state: "State",
  statePlaceholder: "Pick one",
  towns: "Other towns you serve (optional, up to 8)",
  services: "Services you offer (up to 10)",
  hours: "When do you answer calls?",
  emergency: "Do you take emergency calls?",
  emergencyYes: "Yes",
  emergencyNo: "No",
  license: "License number",
  street: "Business street address",
  notes: "Anything else we should know (optional)",
} as const;

export const START_HELP = {
  businessName: "The name customers know you by.",
  // Issue #240: an Other request may be turned down by hand, so this line makes no build promise.
  tradeDescription: "Required if you picked Other business. For example: Dog grooming. A person reads it and tells you by email if we can build your site.",
  website: "We read it when we build your site. Leave it blank if you have none.",
  email: "We use it only for this request.",
  phone: "The number customers call. No card. We will not call you to sell you something. This number goes on your site.",
  towns: "One per line. Add the state if it is not the same as your main city.",
  services: "One per line. For example: Drain cleaning.",
  hours: "For example: Mon to Fri 7am to 6pm. Required for plumbing, drain, HVAC and locksmith work.",
  emergency: "Required for plumbing, drain, HVAC and locksmith work.",
  // Michigan: Mich. Admin. Code R 338.1532. Other states vary.
  license: "Some states require it on your site, like Michigan for roofing, siding, windows and remodeling.",
  // Issue #484: Michigan, Mich. Admin. Code R 338.1532(1). A PO box does not count there.
  street: "As shown on your license. Required in Michigan for roofing, siding, windows and remodeling. Leave it blank otherwise.",
  notes: "Up to 600 characters.",
} as const;

export const START_CONSENT = "You may email me about this request.";
export const START_BUTTON = "Get your site started";
export const START_BESIDE_BUTTON = "We email you only about the site you asked for here. Nothing else.";

export const START_ERROR_SUMMARY = (n: number) => (n === 1 ? "Please fix 1 thing below." : `Please fix ${n} things below.`);
export const START_LIMITED = "Too many requests from here in the last hour. Please try again later.";
export const START_UNAVAILABLE = "This form is not taking requests right now.";

export const START_SENT_EYEBROW = "Sent";
export const START_SENT_HEADING = "We have your request";
export const START_SENT_LEAD = "Here is what happens next.";
export const START_SENT_STEPS = [
  "A person on our team reads what you sent.",
  "They reply to you by email within 2 business days.",
] as const;
export const START_SENT_BUSINESS_DAYS = "Business days are Monday to Friday, not counting US federal holidays.";
export const START_SENT_NO_CHARGE = "Sending this request is free.";
export const START_SENT_HOME = "Back to the home page";
