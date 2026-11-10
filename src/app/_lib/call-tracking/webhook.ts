import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import {
  emptyTwiml,
  forwardTwiml,
  hangupTwiml,
  isE164,
  rejectTwiml,
  verifyTwilioSignature,
  webhookAuthToken,
  type E164,
} from "@/lib/providers/telephony";
import { RECORDING_NOTICE } from "./copy";
import { callTrackingAllows } from "./gate";
import { passThroughForward, realBusinessNumber } from "./pass-through";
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
      const [plan, ownerPhone] = await Promise.all([
        (deps.subscription ?? loadSubscription)(number.slug).catch(() => null),
        (deps.ownerPhone ?? defaultOwnerPhone)(number.slug).catch(() => null),
      ]);
      if (!plan || !callTrackingAllows(plan, deps.live)) {
        // Downgraded, canceled, or unreadable: still put the caller through, untracked.
        return xml(passThroughForward(number, { from: field("From"), ownerPhone }));
      }
      // A failed log write still forwards: the caller reaching the owner matters more than the row.
      await store.recordCallStart(number, { providerCallSid: callSid, caller: field("From"), at: (deps.now ?? (() => new Date()))() }).catch(() => null);
      const from = field("From");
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
      await store.applyCallEvent(callSid, {
        dialStatus: (field("DialCallStatus") ?? "failed").slice(0, 32),
        ...(Number.isInteger(duration) && duration >= 0 ? { durationSeconds: duration } : {}),
        recorded: field("RecordingSid") !== null,
      });
      return xml(hangupTwiml());
    }
    // amd: the owner's leg reports with its own CallSid; ParentCallSid is the caller's call we logged.
    const answeredBy = field("AnsweredBy");
    if (answeredBy) await store.applyCallEvent(field("ParentCallSid") ?? callSid, { answeredBy: answeredBy.slice(0, 32) });
    return xml(emptyTwiml());
  } catch {
    // The number could not be read, so there is nowhere to forward: reject the
    // call rather than leave the caller on Twilio's error message. A callback
    // that fails to write answers empty; the row keeps its last status.
    return xml(event === "voice" ? rejectTwiml() : emptyTwiml());
  }
}
