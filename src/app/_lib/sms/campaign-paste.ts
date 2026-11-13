import { SMS_LINES } from "@/app/_lib/legal/tenant";
import {
  formAlertText,
  inboundTextAlertText,
  missedCallAlertText,
  OPT_IN_BUTTON,
  OWNER_HELP_REPLY,
  OWNER_OPT_IN_CHECKBOX_TEXT,
  OWNER_START_REPLY,
  OWNER_STOP_REPLY,
  ownerConfirmationText,
  PRIVACY_URL,
  TERMS_URL,
} from "@/app/_lib/growth-sms/copy";
import { helpReply, KEYPRESS_SENDING, missedCallConsentText, startReply, stopReply, suggestedTemplate, textBackBody } from "./copy";
import { KEYWORDS } from "./keywords";

/**
 * Issue #12 follow-up 6: the text pasted into Twilio's campaign forms, built
 * from the shipped strings and nothing else. B5 is CustomerReady's own owner
 * alerts campaign (ADR-0052); B6 is each client business's missed-call
 * text-back campaign (ADR-0050). The out-of-repo guide had drifted from the
 * code, and a campaign whose samples or flow differ from what the program
 * sends risks rejection (Twilio 30925), so every customer-facing line here
 * is a call into `growth-sms/copy.ts`, `sms/copy.ts` or `SMS_LINES`, and
 * `campaign-paste.test.ts` pins it. The only prose of its own is the
 * reviewer-facing description and flow narration, ruled on by the
 * compliance officer (docs/03-compliance.md, INV-7, follow-up 6).
 *
 * `docs/legal/sms-campaign-paste.md` is this module printed
 * (`npx tsx --require ./scripts/asset-stub.cjs scripts/sms-campaign-paste.ts`); the test fails if they differ.
 */

/** The opt-in screen for B5, rendered from the real section with fictional data (`scripts/screenshot-owner-optin.tsx`). */
export const OWNER_OPT_IN_SCREENSHOT_FILE = "public/marketing/sms/owner-alerts-opt-in.png";
/** Served from `public/` on the product host once main deploys (middleware `PUBLIC_ASSET_DIRS`: marketing). */
export const OWNER_OPT_IN_SCREENSHOT_URL = "https://customerready.app/marketing/sms/owner-alerts-opt-in.png";
/** Where the opt-in lives, behind sign-in. */
export const OWNER_ACCOUNT_URL = "https://customerready.app/account";

/** Fictional sample values: no customer, no real number (555-01xx is reserved for fiction). */
export const SAMPLE = {
  business: "Alder Creek Plumbing",
  caller: "(616) 555-0142",
  time: "2:15 PM",
} as const;

/**
 * The questions Twilio's campaign form asks beside the text (CR Product's
 * review of PR #209). The answers cover everything the campaign can send,
 * not only the samples: B5 sends fixed strings, so its answers are what the
 * samples carry (`campaign-paste.test.ts` derives them); on B6 the owner
 * writes replies and edits the text-back freely, so a link or a phone number
 * can appear and both answers are Yes (compliance, 2026-11-13).
 */
export interface CampaignFormAnswers {
  /** Twilio's use case code. B5's final type and its monthly fee are Brendan's call at the campaign step. */
  readonly useCase: string;
  readonly useCaseNote: string | null;
  readonly optInType: string;
  readonly embeddedLinks: "Yes" | "No";
  readonly embeddedPhoneNumbers: "Yes" | "No";
  readonly ageGated: "Yes" | "No";
  readonly directLending: "Yes" | "No";
}

export const B5_FORM: CampaignFormAnswers = {
  useCase: "ACCOUNT_NOTIFICATION",
  useCaseNote: "The final type and its monthly fee are Brendan's call at the campaign step.",
  optInType: "Web form",
  embeddedLinks: "No",
  // Samples 2 and 3 carry the caller's number.
  embeddedPhoneNumbers: "Yes",
  ageGated: "No",
  directLending: "No",
};

export const B6_FORM: CampaignFormAnswers = {
  useCase: "CUSTOMER_CARE or LOW_VOLUME",
  useCaseNote: "To be confirmed at the client campaign step.",
  optInType: "Verbal (keypress on the call)",
  // The owner writes replies and edits the text-back freely: a site link or a phone number can appear.
  embeddedLinks: "Yes",
  embeddedPhoneNumbers: "Yes",
  ageGated: "No",
  directLending: "No",
};

export interface CampaignPaste {
  readonly campaign: "B5" | "B6";
  readonly form: CampaignFormAnswers;
  readonly title: string;
  readonly description: string;
  readonly messageFlow: string;
  readonly samples: readonly string[];
  readonly helpReply: string;
  readonly stopReply: string;
  readonly startReply: string;
  readonly helpKeywords: readonly string[];
  readonly optOutKeywords: readonly string[];
  readonly optInKeywords: readonly string[];
}

const KEYS = { helpKeywords: KEYWORDS.help, optOutKeywords: KEYWORDS.stop, optInKeywords: KEYWORDS.start } as const;

/** B5: CustomerReady's alerts to the subscribing business owner, on the HoundStackISV primary brand. */
export function ownerAlertsCampaignPaste(): CampaignPaste {
  const sample = { businessName: SAMPLE.business, caller: SAMPLE.caller, time: SAMPLE.time };
  return {
    campaign: "B5",
    form: B5_FORM,
    title: "CustomerReady owner alerts (The North Consulting LLC)",
    description:
      "CustomerReady, a product of The North Consulting LLC, builds and runs websites for local service businesses. " +
      "A business owner on a plan that includes text alerts can turn them on in their signed-in account. " +
      "Alerts go only to the mobile number the owner enters, and tell them about a missed call, a new text or a new quote request for their own business. " +
      `${SMS_LINES.ALERTS_FREQUENCY} No marketing or promotional texts are sent on this campaign.`,
    messageFlow:
      `The business owner opts in on the Text alerts section of their CustomerReady account page (${OWNER_ACCOUNT_URL}, behind sign-in). ` +
      `They enter their mobile number and tick an unticked checkbox, which must be ticked to turn alerts on. Its text reads: "${OWNER_OPT_IN_CHECKBOX_TEXT}" ` +
      `Then they press "${OPT_IN_BUTTON}". We record the number, the time and the exact checkbox text. ` +
      `One confirmation text is sent: "${ownerConfirmationText(SAMPLE.business)}" ` +
      "Texts are not a condition of buying a plan. " +
      `Screenshot of the opt-in screen: ${OWNER_OPT_IN_SCREENSHOT_URL} Terms: ${TERMS_URL} Privacy: ${PRIVACY_URL}`,
    samples: [
      ownerConfirmationText(SAMPLE.business),
      missedCallAlertText(sample),
      inboundTextAlertText(sample),
      formAlertText({ businessName: SAMPLE.business, time: SAMPLE.time }),
    ],
    helpReply: OWNER_HELP_REPLY,
    stopReply: OWNER_STOP_REPLY,
    startReply: OWNER_START_REPLY,
    ...KEYS,
  };
}

/**
 * B6: one client business's missed-call text-back, on its own secondary
 * brand. `business` is the name on record; `siteOrigin` is the client site's
 * origin, which serves /terms and /privacy once its texting program is on.
 */
export function clientTextBackCampaignPaste(business: string, siteOrigin: string): CampaignPaste {
  const firstText = textBackBody(suggestedTemplate(business));
  return {
    campaign: "B6",
    form: B6_FORM,
    title: `${business} missed-call text-back`,
    description:
      `${business} uses CustomerReady to answer missed calls to the phone number on its website. ` +
      "When a call is missed, the caller can press 1 on the call to get one text from the business at the number they called from. " +
      "After that, the business can text the caller only once the caller has texted the business, and only about the caller's request. No marketing or promotional texts are sent on this campaign.",
    messageFlow:
      "The caller opts in by voice. When a call to the business's website number is missed, the caller hears this recorded offer: " +
      `"${missedCallConsentText(business)}" ` +
      `Nothing is sent unless the caller presses 1. On the keypress we record the number, the time and the exact words of the offer, and the caller hears: "${KEYPRESS_SENDING}" ` +
      "The caller then gets one text. After that, the business can text the caller only once the caller has texted the business. " +
      `Terms: ${siteOrigin}/terms Privacy: ${siteOrigin}/privacy`,
    samples: [firstText, startReply(business)],
    helpReply: helpReply(business),
    stopReply: stopReply(business),
    startReply: startReply(business),
    ...KEYS,
  };
}

function section(p: CampaignPaste): string {
  const list = (xs: readonly string[]) => xs.join(", ");
  const f = p.form;
  return [
    `## ${p.campaign}: ${p.title}`,
    "",
    "### Campaign form answers",
    "",
    `- Use case: ${f.useCase}${f.useCaseNote ? ` (${f.useCaseNote})` : ""}`,
    `- Opt-in type: ${f.optInType}`,
    `- Embedded links: ${f.embeddedLinks}`,
    `- Embedded phone numbers: ${f.embeddedPhoneNumbers}`,
    `- Age-gated content: ${f.ageGated}`,
    `- Direct lending or loan arrangement: ${f.directLending}`,
    "",
    "### Campaign description",
    "",
    p.description,
    "",
    "### Message flow",
    "",
    p.messageFlow,
    "",
    "### Sample messages",
    "",
    ...p.samples.map((s, i) => `${i + 1}. ${s}`),
    "",
    "### Keywords and replies",
    "",
    `- HELP keywords: ${list(p.helpKeywords)}`,
    `- HELP reply: ${p.helpReply}`,
    `- Opt-out keywords: ${list(p.optOutKeywords)}`,
    `- Opt-out reply: ${p.stopReply}`,
    `- Opt-in keywords: ${list(p.optInKeywords)}`,
    `- Opt-in reply: ${p.startReply}`,
    "",
  ].join("\n");
}

/** The client paste as a template: the placeholders are filled per client at submission time. */
export const B6_TEMPLATE_BUSINESS = "{business}";
export const B6_TEMPLATE_ORIGIN = "https://{site}";

/** `docs/legal/sms-campaign-paste.md`, exactly. */
export function campaignPasteMarkdown(): string {
  return [
    "# SMS campaign paste text (issue #12, B5 and B6)",
    "",
    "Generated from `src/app/_lib/sms/campaign-paste.ts` by `npx tsx --require ./scripts/asset-stub.cjs scripts/sms-campaign-paste.ts`. Do not edit by hand:",
    "`campaign-paste.test.ts` fails if this file and the shipped strings differ. Paste each field as it stands.",
    `Sample values are fictional (${SAMPLE.business}, ${SAMPLE.caller}).`,
    "",
    section(ownerAlertsCampaignPaste()),
    `For B6, replace ${B6_TEMPLATE_BUSINESS} with the business name on record and {site} with the client site's host.`,
    "",
    section(clientTextBackCampaignPaste(B6_TEMPLATE_BUSINESS, B6_TEMPLATE_ORIGIN)),
  ].join("\n");
}
