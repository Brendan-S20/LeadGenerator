/**
 * Issue #12: how many billable parts a text is. The approved rule: "A text
 * is one 160-character part (70 if it has an emoji). A longer text counts as
 * more than one." That is the GSM-7 and UCS-2 rule every US carrier uses: a
 * body in the GSM-7 alphabet fits 160 characters in one part and 153 per part
 * once split; any character outside it (an emoji, a curly quote) makes the
 * whole body UCS-2, 70 in one part and 67 per part once split. Twilio reports
 * its own count on send, and that count is what is stored; this is for the
 * fake, for keyword replies answered in TwiML, and for the owner's preview.
 */

const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
/** Characters that take two septets (an escape and the character). */
const GSM7_EXTENDED = "^{}\\[~]|€\f";

export function isGsm7(body: string): boolean {
  for (const ch of body) {
    if (!GSM7_BASIC.includes(ch) && !GSM7_EXTENDED.includes(ch)) return false;
  }
  return true;
}

export function smsSegments(body: string): number {
  if (body.length === 0) return 0;
  if (isGsm7(body)) {
    let septets = 0;
    for (const ch of body) septets += GSM7_EXTENDED.includes(ch) ? 2 : 1;
    return septets <= 160 ? 1 : Math.ceil(septets / 153);
  }
  // UCS-2 counts UTF-16 code units: an emoji outside the basic plane is two.
  const units = body.length;
  return units <= 70 ? 1 : Math.ceil(units / 67);
}
