/** Issue #54: the owner-facing refusal lines. Pure strings, so any surface may import them. */

/**
 * On the claim page, in place of the email form. The owner cannot reach the
 * account page's fact check before claiming, so this asks them to contact us,
 * as the claim page's other refusal does.
 */
export const NO_PHONE_CLAIM_LINE =
  "We need your business phone number before this site can be claimed. Your site is call only, so the phone is how customers reach you. Contact us with the number and we will add it.";

/** On /account, for checkout and publish: the owner is signed in and the fact check is on the same page. */
export const NO_PHONE_LINE =
  "Your site needs your business phone number before you can pick a plan or publish. It is call only, so the phone is how customers reach you. Send us the number when you check your facts, and we will add it.";
