/**
 * The /start form's words. Plain, short, phone first. Nothing here promises
 * speed, a link, or anything after the one email (docs/03 ruling kk F1, R1
 * and R2: what is sent, how many times, and the privacy link, beside the
 * button, before submission).
 */

export const START_EYEBROW = "Start your site";
export const START_HEADING = "Tell us about your business";
export const START_LEAD =
  "We build your site from your answers. We review every request and build a preview. There is no charge for this step.";

export const START_SECTIONS = {
  business: "Your business",
  reach: "How customers reach you",
  area: "Where you work",
  work: "What you do",
  extra: "Anything else",
} as const;

export const START_LABELS = {
  businessName: "Business name",
  trade: "Your trade",
  tradePlaceholder: "Pick one",
  website: "Current website (optional)",
  ownerName: "Your name",
  email: "Email",
  phone: "Business phone",
  acceptsTexts: "This number takes texts, and a person answers them.",
  city: "Main city",
  towns: "Other towns you serve (optional, up to 8)",
  services: "Services you offer (up to 10)",
  hours: "When do you answer calls?",
  emergency: "Do you take emergency calls?",
  emergencyYes: "Yes",
  emergencyNo: "No",
  license: "License number",
  notes: "Anything else we should know (optional)",
} as const;

export const START_HELP = {
  businessName: "The name customers know you by.",
  website: "We read it to start your site. Leave it blank if you have none.",
  email: "We use it only for this request.",
  phone: "The number customers call. It goes on your site.",
  towns: "One per line.",
  services: "One per line. For example: Drain cleaning.",
  hours: "For example: Mon to Fri 7am to 6pm. Required for plumbing, drain, HVAC and locksmith work.",
  emergency: "Required for plumbing, drain, HVAC and locksmith work.",
  license: "Required for roofing, siding, windows and remodeling. Michigan requires it on your site.",
  notes: "Up to 600 characters.",
} as const;

export const START_CONSENT = "You may email me about this request.";
export const START_BUTTON = "Send my request";
export const START_BESIDE_BUTTON = "We will email you once, when your preview is ready. Nothing else.";

export const START_ERROR_SUMMARY = (n: number) => (n === 1 ? "Please fix 1 thing below." : `Please fix ${n} things below.`);
export const START_LIMITED = "Too many requests from here in the last hour. Please try again later.";
export const START_UNAVAILABLE = "This form is not taking requests right now.";

export const START_SENT_EYEBROW = "Sent";
export const START_SENT_HEADING = "We have your request";
export const START_SENT_LEAD = "Here is what happens next.";
export const START_SENT_STEPS = [
  "We review what you sent.",
  "We build a preview of your site.",
  "We email you once, when the preview is ready.",
] as const;
export const START_SENT_NO_CHARGE = "There is no charge.";
export const START_SENT_HOME = "Back to the home page";
