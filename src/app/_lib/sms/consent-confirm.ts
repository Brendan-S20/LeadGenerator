/**
 * Issue #68: the one text that asks a number typed into the quote form to
 * confirm. Off: the words are a placeholder, and `sendText` refuses a
 * placeholder whatever the flag says. A test fails if it is marked approved
 * while the words are still placeholders. The proposed words are in the PR.
 * The answer is YES, already a START keyword (`keywords.ts`).
 */
export interface ConsentConfirm {
  readonly approved: boolean;
  readonly body: (business: string) => string;
}

export const CONSENT_CONFIRM_PLACEHOLDER_MARK = "PLACEHOLDER";

export const SMS_CONSENT_CONFIRM: ConsentConfirm = {
  approved: false as boolean,
  body: (business) => `${CONSENT_CONFIRM_PLACEHOLDER_MARK}: ${business} asks you to reply YES to get texts.`,
};

/** The exact text to send, or null while there are no approved words. */
export function consentConfirmText(business: string, confirm: ConsentConfirm): string | null {
  const body = confirm.body(business).trim();
  return confirm.approved && !body.startsWith(CONSENT_CONFIRM_PLACEHOLDER_MARK) ? body : null;
}
