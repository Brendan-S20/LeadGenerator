import { loadSubscription } from "@/app/_lib/billing/store";
import { smsAllows } from "@/app/_lib/sms/gate";
import { smsStore } from "@/app/_lib/sms/wiring";
import { consentPromptVersion, type SmsStore } from "@/lib/providers/db/sms";
import { toE164 } from "@/lib/providers/telephony";

/**
 * Issue #68: the separate box on a tenant's quote form that says "you may text
 * me". Never checked in advance, never required. It only records the consent:
 * no text is sent from it.
 *
 * Off. It shows, and anything is recorded, only with SMS_FORM_CONSENT_LIVE on,
 * the words approved, texting itself on, and a Growth or Command plan. The
 * words below are placeholders, the proposed ones are in the PR, and a test
 * fails if the approval flag is set while they are still placeholders. Storing
 * a consent needs migration 0081.
 */
export const SMS_FORM_CONSENT_LIVE = false as boolean;
export const SMS_FORM_CONSENT_WORDING_APPROVED = false as boolean;
export const SMS_FORM_CONSENT_PLACEHOLDER = "PLACEHOLDER: {business} may text me about this request.";

export const LEAD_TEXT_CONSENT_FIELD = "text_consent";
export const LEAD_TEXT_CONSENT_VALUE = "yes";

export interface TextConsentDeps {
  readonly formLive: boolean;
  readonly wordingApproved: boolean;
  /** Whether texting is on for this tenant's plan. Read only once both flags above are on. */
  readonly allows: (slug: string) => Promise<boolean>;
  readonly store: () => Pick<SmsStore, "latestConsent" | "appendConsent">;
}

export function defaultTextConsentDeps(): TextConsentDeps {
  return {
    formLive: SMS_FORM_CONSENT_LIVE,
    wordingApproved: SMS_FORM_CONSENT_WORDING_APPROVED,
    allows: async (slug) => smsAllows(await loadSubscription(slug)),
    store: smsStore,
  };
}

/** The box's words for this business, or null when there is no box. A read that fails means no box. */
export async function textConsentWords(slug: string, business: string, deps: TextConsentDeps): Promise<string | null> {
  if (!deps.formLive || !deps.wordingApproved) return null;
  try {
    if (!(await deps.allows(slug))) return null;
  } catch {
    return null;
  }
  return SMS_FORM_CONSENT_PLACEHOLDER.replace(/\{business\}/g, () => business);
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Puts the box above the send button of a live form. */
export function withTextConsentBox(html: string, words: string): string {
  const box = `<label class="nl-consent"><input type="checkbox" name="${LEAD_TEXT_CONSENT_FIELD}" value="${LEAD_TEXT_CONSENT_VALUE}"> ${escape(words)}</label>`;
  return html.split('<button type="submit" class="nl-send">').join(`${box}<button type="submit" class="nl-send">`);
}

/**
 * Records a ticked box as an opt in, with the words shown. A number whose
 * latest event is an opt out stays opted out: anyone can type any number into a
 * web form, so only that phone's own START may undo its STOP.
 */
export async function recordFormTextConsent(slug: string, args: { readonly phone: string; readonly words: string; readonly at: Date }, deps: TextConsentDeps): Promise<"recorded" | "no_number" | "opted_out"> {
  const phone = toE164(args.phone);
  if (phone === null) return "no_number";
  const store = deps.store();
  if ((await store.latestConsent(slug, phone))?.event === "opt_out") return "opted_out";
  await store.appendConsent(slug, { phone, event: "opt_in", source: "quote_form", evidence: args.words, promptVersion: consentPromptVersion(args.words), at: args.at });
  return "recorded";
}
