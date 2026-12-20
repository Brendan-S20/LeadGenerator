/**
 * Issue #65: the words the owner sees and agrees to. The statement is stored
 * word for word on every customer row it covers (0042 `owner_statement`), so
 * a later edit here never changes what an owner agreed to.
 *
 * INV-4 is in the statement itself: every customer the owner adds, not only
 * the happy ones, and nothing offered for a review.
 */

export const OWNER_STATEMENT =
  "Each person I add here was a real customer of my business and gave me their email address. " +
  "I am asking CustomerReady to send each of them one email asking for an honest Google review, and one reminder a week later. " +
  "I will not choose who to add based on whether I expect a good review. I will not add my relatives or anyone who works for my business. I will not offer anything in return for a review.";

export const REVIEW_INTRO =
  "Add customers you have done work for. Each one gets one email asking for a Google review, with a link to your review form, and one reminder a week later. Nothing more.";

export const REVIEW_RULES_LINE =
  "Google does not allow asking only happy customers, or giving anything in return for a review. Every customer here gets the same email.";

export const NO_PLACE_ID_LINE =
  "We do not have your Google listing on record yet, so nothing can be sent. Reply to any email from us and we will add it.";

export const UNAVAILABLE_LINE = "Review request emails come with the Growth and Command plans.";

/** What /account says about a customer whose address is on the suppression list (#65). Words pending Growth review. */
export const STOPPED_LABEL = {
  unsubscribe: "Unsubscribed.",
  hard_bounce: "Bounced, stopped.",
  complaint: "Marked as spam, stopped.",
  operator: "Stopped.",
} as const;

export const STOPPED_TAIL = "No more email will go to this address.";
