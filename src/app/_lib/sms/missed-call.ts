/**
 * Issue #12: the missed-call "press 1" text, as one module. Decided on PR
 * #158: this is the ONE owner of the after-missed-call text, its prompt,
 * its consent record and its send path. #68 (Growth, PR #157) calls it
 * from here instead of keeping a copy.
 *
 * The flow, all behind the caller's own flag:
 *
 *   1. A forwarded call ends missed. `offerMissedCallText` (the #11 dial
 *      callback's hook) answers with TwiML that speaks
 *      `missedCallConsentText` and waits for one key, when every send rule
 *      could pass.
 *   2. The caller presses 1. `handleMissedCallKeypress` stores the consent,
 *      with the exact words spoken as its evidence (`call_keypress`), and
 *      sends one text through `sendText`, the only send path.
 *
 * To use it for another plan, pass `allows` (the plan gate) and `live` (the
 * program flag) in the deps; the registration, suppression, consent, 24
 * hour and quiet-hours rules are the same for every caller.
 */

export {
  missedCallConsentText,
  TEXT_BACK_DISCLOSURE,
  textBackBody,
  KEYPRESS_SENDING,
  KEYPRESS_NOT_SENT,
  KEYPRESS_OPTED_OUT,
} from "./copy";
export {
  textBackOffer as offerMissedCallText,
  handleTextBackKeypress as handleMissedCallKeypress,
  onDialEnded,
  type SmsWebhookDeps as MissedCallDeps,
  type SmsWebhookAnswer,
} from "./webhook";
export { sendText, sendingLine, TEXT_BACK_WINDOW_MS, type SendOutcome, type SendRefusal, type SmsTenant } from "./send";
export { recipientInQuietHours, recipientZones } from "./recipient-zone";
