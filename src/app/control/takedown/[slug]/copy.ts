/**
 * The removal request form's words (issue #98, item 5). Legal APPROVED Oct 30
 * 2026 (Leadership), with the notice on the outreach site
 * (`src/app/_lib/publish/outreach-notice.ts`).
 * The take-down SLA is locked at 5 business days (ADR-0034 amendment, Brendan,
 * Leadership, Oct 30 2026), counted from when we confirm the request is from the
 * business. These words change with it.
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
  sentBody: "Thank you. We will check that the request is from the business. Once we confirm it, we aim to take the site down within 5 business days and will email you when it is done.",
  limited: "Too many requests from here in the last hour. Please try again later.",
  failed: "We could not save your request. Please try again in a few minutes.",
  errors: {
    name: "Enter your name.",
    email: "Enter an email address we can reply to.",
    relationship: "Choose who you are.",
    message: "Keep the message under 1000 characters.",
  },
} as const;
