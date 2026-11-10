import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import {
  emptyTwiml,
  forwardTwiml,
  hangupTwiml,
  isE164,
  plainForwardTwiml,
  rejectTwiml,
  verifyTwilioSignature,
  webhookAuthToken,
  type E164,
} from "@/lib/providers/telephony";
import { RECORDING_NOTICE } from "./copy";
import { trackingNumberAllows } from "./gate";
import { alertOnMissedCall } from "@/app/_lib/growth-sms/alerts";
import type { GrowthSmsDeps } from "@/app/_lib/growth-sms/deps";
import { WEBHOOK_PATH } from "./wiring";

/**
 * Issue #11: Twilio's three deliveries, as plain functions the route wraps.
 *
 *   voice  a call arrives at a tracking number: log it and answer with the
 *          forward. A number we do not serve is rejected. A number whose
 *          tenant is no longer on a plan that tracks calls (a downgrade, a
 *          cancel) or whose plan cannot be read still rings the owner's own
 *          phone with a bare forward, logged and recorded never: a customer
 *          dialing a number printed on the site is never dropped.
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
  readonly now?: () => Date;
  /** Issue #68. Absent, or with `live` false, no owner alert is considered and Growth gets no tracked forward. */
  readonly sms?: GrowthSmsDeps;
}

export interface WebhookAnswer {
  readonly status: number;
  /** TwiML for 200; a bare word otherwise. */
  readonly body: string;
  readonly xml: boolean;
}

const plain = (status: number, body: string): WebhookAnswer => ({ status, body, xml: false });
const xml = (body: string): WebhookAnswer => ({ status: 200, body, xml: true });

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
  const token = webhookAuthToken(field("AccountSid"), deps.env);
  const check = verifyTwilioSignature({ url, params: req.params, header: req.signature, token });
  if (!check.ok) return plain(403, "Forbidden");

  const store = deps.store();
  const callSid = field("CallSid");
  try {
    if (event === "voice") {
      const to = field("To");
      const number = isE164(to) ? await store.numberByE164(to) : null;
      if (!number || !callSid) return xml(rejectTwiml());
      const from = field("From");
      const callerId: E164 = number.callerIdMode === "caller" && isE164(from) ? from : (number.e164 as E164);
      const plan = await (deps.subscription ?? loadSubscription)(number.slug).catch(() => null);
      // Downgraded, canceled or unreadable: still ring the owner's own phone, with nothing logged or recorded. Never drop the call.
      if (!plan || !trackingNumberAllows(plan, deps.live, sms !== null)) return xml(plainForwardTwiml({ forwardTo: number.forwardTo as E164, callerId }));
      // A failed log write still forwards: the caller reaching the owner matters more than the row.
      await store.recordCallStart(number, { providerCallSid: callSid, caller: from, at: (deps.now ?? (() => new Date()))() }).catch(() => null);
      return xml(
        forwardTwiml({
          forwardTo: number.forwardTo as E164,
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
      // TODO(#158): Growth's missed-call "press 1" text is #158's, not #68's
      // (product decision on PR #157). Once #158 lands, call its exported
      // `onDialEnded(call, number, deps)` from `@/app/_lib/sms/webhook` here,
      // answer with the TwiML it returns, and widen its `smsAllows` gate to
      // Growth. Do not rebuild the prompt, the keypress consent or the send.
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
    // The number could not be read, so there is nowhere to forward: reject the
    // call rather than leave the caller on Twilio's error message. A callback
    // that fails to write answers empty; the row keeps its last status.
    return xml(event === "voice" ? rejectTwiml() : emptyTwiml());
  }
}
