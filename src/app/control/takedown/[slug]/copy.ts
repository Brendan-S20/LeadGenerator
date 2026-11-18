/**
 * The removal request form's words (issue #98, item 5). Legal APPROVED Oct 30
 * 2026 (Leadership), with the notice on the outreach site
 * (`src/app/_lib/publish/outreach-notice.ts`).
 * The take-down SLA is locked at 5 business days (ADR-0034 amendment, Brendan,
 * Leadership, Oct 30 2026), counted from when we confirm the request is from the
 * business. These words change with it.
 *
 * Issue #257: the heading, lead, scope, target and the text thank-you are the
 * scope's section 4 wording; `sentBodyPhoto` is Brendan's approved line
 * (Nov 17 2026, 12:02 PM ET, "CR #257: yes, approve the wording"), word for
 * word. The whole-site `sentBody` is unchanged. The scope and target errors
 * reuse the legend and the target label, so the form adds no other words.
 */
export const TAKEDOWN_COPY = {
  title: "Ask us to take a site down",
  heading: "Ask us to take this site, or something on it, down",
  lead: "We made a website for this business from public information. If it is your business and you do not want the site, or something on it is yours or shows you, tell us here.",
  legend: "About you",
  name: "Your name",
  email: "Your email",
  emailHelp: "We use it only to reply about this request.",
  relationship: "You are",
  relationships: { owner: "The owner", staff: "Someone who works there", other: "Someone else" },
  scope: "What should we take down?",
  scopes: { site: "The whole site", photo: "A photo", text: "Something written on it" },
  target: "Which one? Paste the page or photo address, or describe it.",
  message: "Anything we should know (optional)",
  submit: "Send request",
  sentHeading: "Request received",
  sentBody: "Thank you. We will check that the request is from the business. Once we confirm it, we aim to take the site down within 5 business days and will email you when it is done.",
  sentBodyText: "Thank you. We will look at what you pointed to within 1 business day and email you what we did.",
  sentBodyPhoto:
    "Thank you. If the photo is on this site, we swap it for a plain placeholder right away while we look at your request, and we decide within 1 business day. We will email you what we decided.",
  limited: "Too many requests from here in the last hour. Please try again later.",
  failed: "We could not save your request. Please try again in a few minutes.",
  errors: {
    name: "Enter your name.",
    email: "Enter an email address we can reply to.",
    relationship: "Choose who you are.",
    scope: "What should we take down?",
    target: "Which one? Paste the page or photo address, or describe it.",
    message: "Keep the message under 1000 characters.",
  },
} as const;
