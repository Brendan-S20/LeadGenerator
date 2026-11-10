import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallRow, CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import {
  emptyTwiml,
  forwardTwiml,
  hangupTwiml,
  isE164,
  passthroughForwardTwiml,
  rejectTwiml,
  verifyTwilioSignature,
  webhookAuthToken,
  type E164,
} from "@/lib/providers/telephony";
import { RECORDING_NOTICE } from "./copy";
import { callTrackingAllows } from "./gate";
import { WEBHOOK_PATH } from "./wiring";

/**
 * Issue #11: Twilio's three deliveries, as plain functions the route wraps.
 *
 *   voice  a call arrives at a tracking number: log it, answer with the
 *          forward (or a reject for a number we do not serve, or a tenant
 *          no longer on Command).
 *   dial   the forward ended: DialCallStatus, DialCallDuration, and a
 *          RecordingSid when the dial recorded.
 *   amd    machine detection on the owner's leg: AnsweredBy.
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
  /**
   * Issue #12: called when a dial ends, with the merged call row and its
   * number. It may answer with TwiML that offers a missed caller a text;
   * null (or a throw) keeps the hangup. Absent, nothing changes from #11.
   */
  readonly onDialEnded?: (call: CallRow, number: TrackingNumberRow) => Promise<string | null>;
  /** Issue #12: a subaccount's auth token, for numbers bought in a client subaccount. Absent, those deliveries are refused. */
  readonly subaccountToken?: (accountSid: string) => string | null;
}

export interface WebhookAnswer {
  readonly status: number;
  /** TwiML for 200; a bare word otherwise. */
  readonly body: string;
  readonly xml: boolean;
}

/** The owner's real phone, with the caller's number shown when it is one, else the tracking number. */
function passthrough(number: TrackingNumberRow, from: string | null): string {
  return passthroughForwardTwiml({ forwardTo: number.forwardTo as E164, callerId: isE164(from) ? from : (number.e164 as E164) });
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
  if (!deps.origin) return plain(403, "Forbidden");
  const field = (name: string): string | null => req.params.find(([k]) => k === name)?.[1] ?? null;
  const url = `${deps.origin}${WEBHOOK_PATH}/${event}${req.search}`;
  const token = webhookAuthToken(field("AccountSid"), deps.env, deps.subaccountToken);
  const check = verifyTwilioSignature({ url, params: req.params, header: req.signature, token });
  if (!check.ok) return plain(403, "Forbidden");

  const store = deps.store();
  const callSid = field("CallSid");
  // The voice delivery's number once read, so any later failure still forwards the caller.
  let known: TrackingNumberRow | null = null;
  try {
    if (event === "voice") {
      const to = field("To");
      const number = isE164(to) ? await store.numberByE164(to) : null;
      if (!number) return xml(rejectTwiml());
      known = number;
      const from = field("From");
      const plan = await (deps.subscription ?? loadSubscription)(number.slug).catch(() => null);
      // A downgrade, a cancel, an unreadable plan or a delivery with no call
      // SID still reaches the owner: a plain forward, never a dropped call.
      if (!callSid || !plan || !callTrackingAllows(plan, deps.live)) return xml(passthrough(number, from));
      // A failed log write still forwards: the caller reaching the owner matters more than the row.
      await store.recordCallStart(number, { providerCallSid: callSid, caller: field("From"), at: (deps.now ?? (() => new Date()))() }).catch(() => null);
      const callerId: E164 = number.callerIdMode === "caller" && isE164(from) ? from : (number.e164 as E164);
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
      if (row && deps.onDialEnded) {
        const to = field("To");
        const number = isE164(to) ? await store.numberByE164(to).catch(() => null) : null;
        const offer = number && number.id === row.trackingNumberId ? await deps.onDialEnded(row, number).catch(() => null) : null;
        if (offer) return xml(offer);
      }
      return xml(hangupTwiml());
    }
    // amd: the owner's leg reports with its own CallSid; ParentCallSid is the caller's call we logged.
    const answeredBy = field("AnsweredBy");
    if (answeredBy) await store.applyCallEvent(field("ParentCallSid") ?? callSid, { answeredBy: answeredBy.slice(0, 32) });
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
      return xml(passthrough(known, field("From")));
    } catch {
      return xml(rejectTwiml());
    }
  }
}
