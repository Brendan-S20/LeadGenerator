/**
 * The removal request form's words (issue #98, item 5). Legal APPROVED Oct 30
 * 2026 (Leadership), with the notice on the outreach site
 * (`src/app/_lib/publish/outreach-notice.ts`).
 * No promise of a time to act: the take-down SLA is Brendan's to set in the
 * ADR-0034 amendment, and these words change with it.
 */
export const TAKEDOWN_COPY = {
  title: "Ask us to take a site down",
  heading: "Ask us to take this site down",
  lead: "We made a website for this business from public information. If it is your business and you do not want the site, tell us here and we will take it down.",
  legend: "About you",
  name: "Your name",
  email: "Your email",
  emailHelp: "We use it only to reply about this request.",
  relationship: "You are",
  relationships: { owner: "The owner", staff: "Someone who works there", other: "Someone else" },
  message: "Anything we should know (optional)",
  submit: "Send request",
  sentHeading: "Request received",
  sentBody: "Thank you. We will check that the request is from the business, take the site down, and email you when it is done.",
  limited: "Too many requests from here in the last hour. Please try again later.",
  failed: "We could not save your request. Please try again in a few minutes.",
  errors: {
    name: "Enter your name.",
    email: "Enter an email address we can reply to.",
    relationship: "Choose who you are.",
    message: "Keep the message under 1000 characters.",
  },
} as const;
