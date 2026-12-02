import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import type { CallRow, CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import {
  emptyTwiml,
  forwardTwiml,
  hangupTwiml,
  isE164,
  rejectTwiml,
  verifyTwilioSignature,
  resolveWebhookAuthToken,
  type SubaccountTokenLookup,
  type E164,
} from "@/lib/providers/telephony";
import { RECORDING_NOTICE } from "./copy";
import { trackingNumberAllows } from "./gate";
import { numberServesAccount, type SubaccountOwnerLookup } from "./number-owner";
import { passThroughForward, realBusinessNumber } from "./pass-through";
import { alertOnMissedCall } from "@/app/_lib/growth-sms/alerts";
import type { GrowthSmsDeps } from "@/app/_lib/growth-sms/deps";
import { WEBHOOK_PATH } from "./wiring";

/**
 * Issue #11: Twilio's three deliveries, as plain functions the route wraps.
 *
 *   voice  a call arrives at a tracking number: log it and answer with the
 *          forward. A number whose plan no longer includes call tracking
 *          forwards untracked (`passThroughForward`): callers are never
 *          dropped. Only a number no tenant holds is rejected.
 *   dial   the forward ended: DialCallStatus, DialCallDuration, and a
 *          RecordingSid when the dial recorded.
 *   amd    machine detection on the owner's leg: AnsweredBy.
 *
 * Issue #68 rides on the dial and amd callbacks: once a call's status is
 * missed or voicemail the owner alert is considered (`alertOnMissedCall`,
 * once per call however many callbacks see it). It is skipped unless `sms`
 * is given and GROWTH_SMS_ALERTS_LIVE is on, and it cannot fail the call:
 * an error there answers as #11 did. The missed-call "press 1" text to the
 * caller is #158's (see the TODO in the dial branch).
 *
 * Every delivery is checked first: the flag (404, nothing read), then the
 * signature over the exact public URL with the account's own token (403 on
 * anything short of a match), and only then the store. A call is logged the
 * moment it arrives and updated as each callback lands, so it is on the
 * owner's dashboard on the next page load (issue #11: within a minute).
 */

export type WebhookEvent = "voice" | "dial" | "amd";
export const WEBHOOK_EVENTS: readonly WebhookEvent[] = ["voice", "dial", "amd"];

export interface WebhookDeps {
  readonly live: boolean;
  readonly origin: string | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly store: () => CallTrackingStore;
  readonly subscription?: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  /** The business's confirmed phone now, for an untracked forward. */
  readonly ownerPhone?: (slug: string) => Promise<string | null>;
  readonly now?: () => Date;
  /** Issue #68. Absent, or with `live` false, no owner alert is considered and Growth gets no tracked forward. */
  readonly sms?: GrowthSmsDeps;
  /**
   * Issue #12: called when a dial ends, with the merged call row and its
   * number. It may answer with TwiML that offers a missed caller a text;
   * null (or a throw) keeps the hangup. Absent, nothing changes from #11.
   */
  readonly onDialEnded?: (call: CallRow, number: TrackingNumberRow) => Promise<string | null>;
  /** Issue #12: a subaccount's auth token, for numbers bought in a client subaccount. Absent, those deliveries are refused. */
  readonly subaccountToken?: SubaccountTokenLookup;
  /**
   * Issue #12: the client a subaccount is filed under (`SmsStore.accountBySubaccount`).
   * A number is served only for its own client's account (`numberServesAccount`).
   * Absent, only numbers in the main account are served.
   */
  readonly subaccountOwner?: SubaccountOwnerLookup;
}

export interface WebhookAnswer {
  readonly status: number;
  /** TwiML for 200; a bare word otherwise. */
  readonly body: string;
  readonly xml: boolean;
}

const plain = (status: number, body: string): WebhookAnswer => ({ status, body, xml: false });
const xml = (body: string): WebhookAnswer => ({ status: 200, body, xml: true });

async function defaultOwnerPhone(slug: string): Promise<string | null> {
  return (await loadProspect(slug))?.facts.phone ?? null;
}

export async function handleTwilioWebhook(
  event: string,
  req: { readonly search: string; readonly params: ReadonlyArray<readonly [string, string]>; readonly signature: string | null },
  deps: WebhookDeps,
): Promise<WebhookAnswer> {
  if (!deps.live) return plain(404, "Not found");
  if (!(WEBHOOK_EVENTS as readonly string[]).includes(event)) return plain(404, "Not found");
  const sms = deps.sms?.live ? deps.sms : null;
  if (!deps.origin) return plain(403, "Forbidden");
  const field = (name: string): string | null => req.params.find(([k]) => k === name)?.[1] ?? null;
  const url = `${deps.origin}${WEBHOOK_PATH}/${event}${req.search}`;
  const token = await resolveWebhookAuthToken(field("AccountSid"), deps.env, deps.subaccountToken);
  const check = verifyTwilioSignature({ url, params: req.params, header: req.signature, token });
  if (!check.ok) return plain(403, "Forbidden");

  const store = deps.store();
  const callSid = field("CallSid");
  // The voice delivery's number once read, so any later failure still forwards the caller.
  let known: TrackingNumberRow | null = null;
  let knownPhone: string | null = null;
  try {
    if (event === "voice") {
      const to = field("To");
      const found = isE164(to) ? await store.numberByE164(to) : null;
      // A number filed under one client but sitting in another client's account is not that delivery's to act on.
      const number = found && (await numberServesAccount(found, field("AccountSid"), deps.env, deps.subaccountOwner)) ? found : null;
      if (!number) return xml(rejectTwiml());
      known = number;
      const from = field("From");
      const [plan, ownerPhone] = await Promise.all([
        (deps.subscription ?? loadSubscription)(number.slug).catch(() => null),
        (deps.ownerPhone ?? defaultOwnerPhone)(number.slug).catch(() => null),
      ]);
      knownPhone = ownerPhone;
      // Downgraded, canceled, unreadable, or a delivery with no call SID:
      // still put the caller through, untracked (#154's shared pass-through).
      if (!callSid || !plan || !trackingNumberAllows(plan, deps.live, sms !== null)) {
        return xml(passThroughForward(number, { from, ownerPhone }));
      }
      // A failed log write still forwards: the caller reaching the owner matters more than the row.
      await store.recordCallStart(number, { providerCallSid: callSid, caller: field("From"), at: (deps.now ?? (() => new Date()))() }).catch(() => null);
      const callerId: E164 = number.callerIdMode === "caller" && isE164(from) ? from : (number.e164 as E164);
      return xml(
        forwardTwiml({
          // The business's confirmed phone now, so a corrected phone is honored without a new number.
          forwardTo: realBusinessNumber(number, ownerPhone),
          callerId,
          dialActionUrl: `${deps.origin}${WEBHOOK_PATH}/dial`,
          amdCallbackUrl: `${deps.origin}${WEBHOOK_PATH}/amd`,
          recordingNotice: number.recordingEnabled && number.recordingGrantId !== null ? RECORDING_NOTICE : null,
        }),
      );
    }
    if (!callSid) return xml(emptyTwiml());
    if (event === "dial") {
      const duration = Number.parseInt(field("DialCallDuration") ?? "", 10);
      const row = await store.applyCallEvent(callSid, {
        dialStatus: (field("DialCallStatus") ?? "failed").slice(0, 32),
        ...(Number.isInteger(duration) && duration >= 0 ? { durationSeconds: duration } : {}),
        recorded: field("RecordingSid") !== null,
      });
      if (sms && row) await alertOnMissedCall(row, sms).catch(() => null);
      // Issue #12's missed-call offer. #68 (PR #157) calls its owner alert (`alertOnMissedCall`) beside this, on the same row.
      if (row && deps.onDialEnded) {
        const to = field("To");
        const number = isE164(to) ? await store.numberByE164(to).catch(() => null) : null;
        const serves = number !== null && (await numberServesAccount(number, field("AccountSid"), deps.env, deps.subaccountOwner));
        const offer = number && serves && number.id === row.trackingNumberId ? await deps.onDialEnded(row, number).catch(() => null) : null;
        if (offer) return xml(offer);
      }
      // TODO(#68): Growth's press-1 offer is #158's `onDialEnded`; to give it to Growth, widen
      // #158's `smsAllows` gate. Do not rebuild the prompt, the keypress consent or the send here.
      return xml(hangupTwiml());
    }
    // amd: the owner's leg reports with its own CallSid; ParentCallSid is the caller's call we logged.
    const answeredBy = field("AnsweredBy");
    if (answeredBy) {
      const row = await store.applyCallEvent(field("ParentCallSid") ?? callSid, { answeredBy: answeredBy.slice(0, 32) });
      if (sms && row) await alertOnMissedCall(row, sms).catch(() => null);
    }
    return xml(emptyTwiml());
  } catch {
    // A voice delivery whose number was read is forwarded plainly, whatever
    // failed after. Only when the number itself could not be read is there
    // nowhere to forward, and the call is rejected rather than left on
    // Twilio's error message. A callback that fails to write answers empty;
    // the row keeps its last status.
    if (event !== "voice") return xml(emptyTwiml());
    if (!known) return xml(rejectTwiml());
    try {
      return xml(passThroughForward(known, { from: field("From"), ownerPhone: knownPhone }));
    } catch {
      return xml(rejectTwiml());
    }
  }
}
