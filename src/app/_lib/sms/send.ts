import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { SmsAccountRow, SmsMessageRow, SmsStore } from "@/lib/providers/db/sms";
import { isE164, SMS_BODY_MAX, type E164, type MessagingProvider } from "@/lib/providers/telephony";
import { consentConfirmText, SMS_CONSENT_CONFIRM, type ConsentConfirm } from "./consent-confirm";
import { smsAllows } from "./gate";
import type { SmsNotifier } from "./notify";
import { lineTypeOf, type LineTypeLookup } from "./line-type";
import { senderReadiness, type ReadinessGap } from "./readiness";
import { recipientInQuietHours } from "./recipient-zone";
import { checkUsage, type UsageCheckResult } from "./usage";

/**
 * Issue #12: the one path a text leaves by. Every outbound text the app
 * sends (a missed-call text-back, an owner's reply) goes through `sendText`,
 * and `sendText` checks, in this order, before the provider is called (a
 * text-back first passes `textBackReadiness`, the 12-A sender check, which
 * also requires the owner's approved wording):
 *
 *   1. the flags and the plan (SMS_TEXT_BACK_LIVE, CALL_TRACKING_LIVE, Command)
 *   2. registration: the tenant's campaign is `approved`
 *   3. a live tracking number in the tenant's own subaccount
 *   4. suppression: the recipient's latest consent event is not an opt-out
 *      (INV-25 applied to texts; checked here, inside the send, every time)
 *   5. consent: a text-back needs the caller's keypress; a reply needs a
 *      text from that person first (a keypress alone allows no reply). A
 *      number only pending from the quote form gets one `consent_request`,
 *      with the approved words, and nothing else
 *   6. (text-backs) the caller's line is a mobile: landline, voip, unknown and a
 *      failed lookup get nothing (`line_type`, #68)
 *   7. the 24 hour limit: one text-back per caller per day
 *   8. quiet hours: nothing that is not a reply between 8 PM and 8 AM in
 *      the recipient's own zone, from their area code. S6 binds texts to a
 *      business's customers, which is everything this path sends; owner
 *      alerts (#68) go by `growth-sms/alerts.ts` and send at any hour
 *      (Brendan, Nov 12 2026, `quiet-hours-scope.test.ts`)
 *
 * Keyword answers (STOP, START, HELP) are not sends: they are the TwiML
 * answer to the person's own text (`webhook.ts`).
 *
 * After a text is sent and recorded, usage is checked in the background
 * (`usage`). That check can never refuse, delay or undo the text.
 */

export interface SmsTenant {
  readonly slug: string;
  readonly subscription: Pick<SubscriptionRecord, "state" | "tier" | "billingAnchorDay" | "startedAt">;
  readonly businessName: string;
  readonly timeZone: string;
}

export interface SmsDeps {
  readonly sms: SmsStore;
  readonly calls: CallTrackingStore;
  readonly messaging: MessagingProvider;
  readonly notifier: SmsNotifier;
  /** SMS_TEXT_BACK_LIVE and CALL_TRACKING_LIVE together, or the caller's own program flag (#68 passes GROWTH_SMS_ALERTS_LIVE). */
  readonly live: boolean;
  /**
   * Which plans may text. Default `smsAllows` (Growth and Command). A caller may
   * pass its own gate here and reuses everything else unchanged: registration,
   * suppression, consent, the 24 hour limit and quiet hours still apply.
   */
  readonly allows?: (subscription: Pick<SubscriptionRecord, "state" | "tier">) => boolean;
  /** #68: line-type lookup for text-backs. Absent, every caller is `unknown` and no text-back sends. */
  readonly lineType?: LineTypeLookup;
  /** The confirmation request's words. Default `SMS_CONSENT_CONFIRM`, which cannot send. */
  readonly confirm?: ConsentConfirm;
  readonly now?: () => Date;
}

export type SendKind = "text_back" | "reply" | "consent_request";

export type SendRefusal =
  | "disabled"
  | "not_registered"
  | "no_number"
  | "invalid"
  | "suppressed"
  | "no_consent"
  | "rate_limited"
  | "line_type"
  | "quiet_hours"
  | "failed";

export type SendOutcome =
  | { readonly ok: true; readonly message: SmsMessageRow; readonly usage: Promise<UsageCheckResult> }
  | { readonly ok: false; readonly reason: SendRefusal; readonly missing?: ReadinessGap };

export const TEXT_BACK_WINDOW_MS = 24 * 60 * 60 * 1000;
/** A text within this long of the person's own text or keypress is a reply, not a new conversation. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The tenant's texting account and number when both are ready to send, else why not. */
export async function sendingLine(
  tenant: SmsTenant,
  deps: Pick<SmsDeps, "sms" | "calls" | "live" | "allows">,
): Promise<{ readonly ok: true; readonly account: SmsAccountRow; readonly number: TrackingNumberRow } | { readonly ok: false; readonly reason: SendRefusal }> {
  const allowed = deps.allows ? deps.live && deps.allows(tenant.subscription) : smsAllows(tenant.subscription, deps.live);
  if (!allowed) return { ok: false, reason: "disabled" };
  const account = await deps.sms.account(tenant.slug);
  if (!account || account.closedAt !== null || account.registrationStatus !== "approved" || account.subaccountSid === null) return { ok: false, reason: "not_registered" };
  const number = await deps.calls.activeNumber(tenant.slug, "site");
  if (!number || number.providerAccount !== account.subaccountSid) return { ok: false, reason: "no_number" };
  return { ok: true, account, number };
}

const GAP_REFUSAL: Readonly<Record<ReadinessGap, SendRefusal>> = {
  plan: "disabled",
  account: "not_registered",
  subaccount: "not_registered",
  registration: "not_registered",
  template: "not_registered",
  number: "no_number",
  unknown: "failed",
};

/**
 * Issue #12 (12-A): a text-back is offered and sent only when the client's
 * sender is ready (`senderReadiness`, which fails closed). A refusal names the
 * missing piece and logs it, with the tenant and nothing about the caller.
 */
export async function textBackReadiness(
  tenant: Pick<SmsTenant, "slug" | "subscription">,
  deps: Pick<SmsDeps, "sms" | "calls" | "live" | "allows">,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: SendRefusal; readonly missing: ReadinessGap }> {
  const state = await senderReadiness(tenant, deps);
  if (state.ready) return { ok: true };
  console.warn(JSON.stringify({ event: "sms.text_back.not_ready", tenantSlug: tenant.slug, missing: state.missing }));
  return { ok: false, reason: GAP_REFUSAL[state.missing], missing: state.missing };
}

/**
 * Text-backs to one caller of one tenant run one at a time inside this process. The 24 hour
 * check reads the thread and the send records it afterwards; without this, two deliveries of
 * the same keypress (Twilio retries a slow webhook while the first is still running) both read
 * an empty thread and both text the caller. The tail is dropped once idle, so the map stays small.
 * It does not cover two server instances; a store-level claim would be needed for that.
 */
const textBackTails = new Map<string, Promise<unknown>>();

async function serialized<T>(key: string, run: () => Promise<T>): Promise<T> {
  const before = textBackTails.get(key) ?? Promise.resolve();
  const mine = before.then(run, run);
  const tail = mine.catch(() => undefined);
  textBackTails.set(key, tail);
  try {
    return await mine;
  } finally {
    if (textBackTails.get(key) === tail) textBackTails.delete(key);
  }
}

export function sendText(tenant: SmsTenant, req: { readonly to: string; readonly body: string; readonly kind: SendKind }, deps: SmsDeps): Promise<SendOutcome> {
  return req.kind !== "reply" ? serialized(`${tenant.slug}\u0000${req.to}`, () => sendTextNow(tenant, req, deps)) : sendTextNow(tenant, req, deps);
}

async function sendTextNow(tenant: SmsTenant, req: { readonly to: string; readonly body: string; readonly kind: SendKind }, deps: SmsDeps): Promise<SendOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  if (req.kind === "text_back") {
    const ready = await textBackReadiness(tenant, deps);
    if (!ready.ok) return ready;
  }
  let line: Awaited<ReturnType<typeof sendingLine>>;
  try {
    line = await sendingLine(tenant, deps);
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (!line.ok) return line;
  const { account, number } = line;
  const body = typeof req.body === "string" ? req.body.trim() : "";
  if (!isE164(req.to) || req.to === number.e164 || body.length < 1 || body.length > SMS_BODY_MAX) return { ok: false, reason: "invalid" };
  const to: E164 = req.to;

  try {
    const consent = await deps.sms.latestConsent(tenant.slug, to);
    if (consent?.event === "opt_out") return { ok: false, reason: "suppressed" };

    const thread = (await deps.sms.messages(tenant.slug)).filter((m) => m.counterpart === to);
    const lastInbound = thread.find((m) => m.direction === "inbound") ?? null;
    const keypress = consent?.event === "opt_in" && consent.source === "call_keypress" ? consent : null;

    if (req.kind === "consent_request") {
      if (consent?.event !== "opt_in_pending") return { ok: false, reason: "no_consent" };
      if (body !== consentConfirmText(tenant.businessName, deps.confirm ?? SMS_CONSENT_CONFIRM)) return { ok: false, reason: "invalid" };
      if (thread.some((m) => m.kind === "consent_request")) return { ok: false, reason: "rate_limited" };
    } else if (consent?.event === "opt_in_pending") {
      return { ok: false, reason: "no_consent" };
    } else if (req.kind === "text_back") {
      if (!keypress) return { ok: false, reason: "no_consent" };
      if ((await lineTypeOf(to, deps.lineType, tenant.slug)) !== "mobile") return { ok: false, reason: "line_type" };
      const recent = thread.find((m) => m.kind === "text_back" && now.getTime() - new Date(m.at).getTime() < TEXT_BACK_WINDOW_MS);
      if (recent) return { ok: false, reason: "rate_limited" };
    } else if (!lastInbound) {
      // A keypress allowed one text-back, not a conversation: only a person who texted us gets replies.
      return { ok: false, reason: "no_consent" };
    }

    const lastTheirs = [lastInbound?.at, keypress?.at].filter((x): x is string => typeof x === "string").sort().pop() ?? null;
    const isReply = lastTheirs !== null && now.getTime() - new Date(lastTheirs).getTime() < REPLY_WINDOW_MS;
    // The recipient's own local time, from their area code (recipient-zone.ts), never the business's.
    if (!isReply && recipientInQuietHours(now, to, tenant.timeZone)) return { ok: false, reason: "quiet_hours" };
  } catch {
    return { ok: false, reason: "failed" };
  }

  let sent: Awaited<ReturnType<MessagingProvider["sendSms"]>>;
  try {
    sent = await deps.messaging.sendSms({ account: account.subaccountSid!, from: number.e164 as E164, to, body });
  } catch {
    return { ok: false, reason: "failed" };
  }
  let message: SmsMessageRow;
  try {
    message = await deps.sms.recordMessage(tenant.slug, {
      direction: "outbound",
      kind: req.kind,
      counterpart: to,
      businessNumber: number.e164,
      body,
      segments: sent.segments,
      providerSid: sent.sid,
      at: now,
    });
  } catch {
    // Sent but not recorded: the text is out. Report it as sent so the owner does not send it twice.
    message = { id: "unrecorded", slug: tenant.slug, direction: "outbound", kind: req.kind, counterpart: to, businessNumber: number.e164, body, segments: sent.segments, providerSid: sent.sid, at: now.toISOString() };
  }
  const usage = checkUsage(tenant.slug, "texts", {
    store: deps.sms,
    calls: (slug) => deps.calls.calls(slug),
    notifier: deps.notifier,
    subscription: tenant.subscription,
    timeZone: tenant.timeZone,
    now,
  });
  return { ok: true, message, usage };
}
