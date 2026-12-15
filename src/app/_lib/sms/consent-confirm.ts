/**
 * Issue #68: the one text that asks a number typed into the quote form to
 * confirm. Brendan approved these exact words on Dec 15, 2026; a test holds
 * them. That approval sends nothing: `approved` is the switch, and it is off.
 * `sendText` also refuses a placeholder, whatever the switch says.
 * The answer is YES, already a START keyword (`keywords.ts`).
 */
export interface ConsentConfirm {
  readonly approved: boolean;
  readonly body: (business: string) => string;
}

export const CONSENT_CONFIRM_PLACEHOLDER_MARK = "PLACEHOLDER";

export const SMS_CONSENT_CONFIRM: ConsentConfirm = {
  approved: false as boolean,
  body: (business) =>
    `${business}: Reply YES to get texts about the quote request made with this number. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. If this wasn't you, ignore this.`,
};

/** The exact text to send, or null while it is switched off or a placeholder. */
export function consentConfirmText(business: string, confirm: ConsentConfirm): string | null {
  const body = confirm.body(business).trim();
  return confirm.approved && !body.startsWith(CONSENT_CONFIRM_PLACEHOLDER_MARK) ? body : null;
}
