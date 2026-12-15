import type { CallRow, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import {
  emptyTwiml,
  isE164,
  messageTwiml,
  sayHangupTwiml,
  smsSegments,
  textBackOfferTwiml,
  verifyTwilioSignature,
  resolveWebhookAuthToken,
  type SubaccountTokenLookup,
  type E164,
} from "@/lib/providers/telephony";
import { SMS_MEDIA_MAX, type NewMessage, type SmsMessageRow } from "@/lib/providers/db/sms";
import { alertOnInboundText } from "@/app/_lib/growth-sms/alerts";
import { applyOwnerKeyword } from "@/app/_lib/growth-sms/owner";
import type { GrowthSmsDeps } from "@/app/_lib/growth-sms/deps";
import { WEBHOOK_PATH } from "@/app/_lib/call-tracking/wiring";
import { numberServesAccount } from "@/app/_lib/call-tracking/number-owner";
import { SMS_PICTURE_COUNTING_LIVE } from "./flag";
import { consentPromptVersion, helpReply, KEYPRESS_NOT_SENT, KEYPRESS_OPTED_OUT, KEYPRESS_SENDING, missedCallConsentText, startReply, stopReply, textBackBody } from "./copy";
import { keywordOf } from "./keywords";
import { lineTypeOf } from "./line-type";
import { REPLY_WINDOW_MS, sendingLine, sendText, TEXT_BACK_WINDOW_MS, textBackReadiness, type SmsDeps, type SmsTenant } from "./send";
import { checkUsage } from "./usage";

/**
 * Issue #12: Twilio's texting deliveries, as plain functions the routes wrap.
 *
 *   sms       POST /api/telephony/twilio/sms: a customer texted a tracking
 *             number. STOP, START and HELP are handled on every one.
 *   textback  POST /api/telephony/twilio/textback: the caller's keypress
 *             after a missed call was offered a text.
 *
 * And `textBackOffer`, which the #11 dial callback calls when a call ends
 * missed, to ask the caller whether they want a text.
 *
 * Issue #68 rides on the sms delivery: once a customer's text that is not a
 * keyword is recorded, and their number has no open conversation, the owner
 * alert is considered (`alertOnInboundText`, once per message SID). It is
 * skipped unless `ownerAlerts` is given and GROWTH_SMS_ALERTS_LIVE is on,
 * and it cannot change the answer.
 *
 * And the owner's half of #68: STOP, START or HELP texted to CustomerReady's
 * own alert number (a number in the main account that is no tracking number)
 * from an owner's registered mobile goes to `applyOwnerKeyword`
 * (`ownerKeywordAnswer`). This route opens for it while either
 * SMS_TEXT_BACK_LIVE or GROWTH_SMS_ALERTS_LIVE is on, so an owner's STOP is
 * read whenever alerts can send.
 *
 * Every delivery is checked first, as #11's are: the flag (404, nothing
 * read), then the signature over the exact public URL with the token of the
 * account that owns the number (403 on anything short of a match, including
 * a subaccount whose token cannot be looked up), and only then the stores.
 */

export interface SmsWebhookDeps extends SmsDeps {
  readonly origin: string | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** A subaccount's auth token (production: asked of Twilio, kept in memory only). Absent, subaccount deliveries are refused. */
  readonly subaccountToken?: SubaccountTokenLookup;
  /** The tenant's plan, name and zone, by slug. Null when the tenant cannot be read. */
  readonly tenant: (slug: string) => Promise<SmsTenant | null>;
  /** Issue #68. Absent, or with `live` false, no owner alert is considered. */
  readonly ownerAlerts?: GrowthSmsDeps;
  /** Default SMS_PICTURE_COUNTING_LIVE. */
  readonly countPictures?: boolean;
}

export interface SmsWebhookAnswer {
  readonly status: number;
  readonly body: string;
  readonly xml: boolean;
}

type Req = { readonly search: string; readonly params: ReadonlyArray<readonly [string, string]>; readonly signature: string | null };

const plain = (status: number, body: string): SmsWebhookAnswer => ({ status, body, xml: false });
const xml = (body: string): SmsWebhookAnswer => ({ status: 200, body, xml: true });

async function verified(
  event: string,
  req: Req,
  deps: SmsWebhookDeps,
): Promise<{ ok: true; field: (n: string) => string | null } | { ok: false; answer: SmsWebhookAnswer }> {
  // The sms route also carries owners' STOP while owner alerts are on; the keypress route is texting's alone.
  const open = deps.live || (event === "sms" && deps.ownerAlerts?.live === true);
  if (!open) return { ok: false, answer: plain(404, "Not found") };
  if (!deps.origin) return { ok: false, answer: plain(403, "Forbidden") };
  const field = (name: string): string | null => req.params.find(([k]) => k === name)?.[1] ?? null;
  const token = await resolveWebhookAuthToken(field("AccountSid"), deps.env, deps.subaccountToken);
  const check = verifyTwilioSignature({ url: `${deps.origin}${WEBHOOK_PATH}/${event}${req.search}`, params: req.params, header: req.signature, token });
  if (!check.ok) return { ok: false, answer: plain(403, "Forbidden") };
  return { ok: true, field };
}

/**
 * The number a delivery is for, only when it lives in the account that
 * signed the delivery and that account is the number's own client's
 * (`numberServesAccount`): a number filed under one client but sitting in
 * another client's subaccount is refused. `onUnread` hears of a read that
 * failed; a failed owner read refuses the number like a mismatch.
 */
async function numberFor(to: string | null, accountSid: string | null, deps: SmsWebhookDeps, onUnread?: () => void): Promise<TrackingNumberRow | null> {
  if (!isE164(to) || !accountSid) return null;
  const heard = (e: unknown): never => {
    onUnread?.();
    throw e;
  };
  const number = await deps.calls.numberByE164(to).catch(heard);
  if (!number) return null;
  const ownerOf = (sid: string) => deps.sms.accountBySubaccount(sid).catch(heard);
  return (await numberServesAccount(number, accountSid, deps.env, ownerOf)) ? number : null;
}

/**
 * Whether the number already had an open conversation when this text came in:
 * within the reply window before it, an earlier text of theirs that is not a
 * keyword, or the owner's reply to them. Our automatic texts open none. The
 * row itself is left out, so Twilio's retry of one delivery reads the same.
 */
async function openConversation(slug: string, row: SmsMessageRow, deps: SmsWebhookDeps): Promise<boolean> {
  const at = Date.parse(row.at);
  return (await deps.sms.messages(slug)).some(
    (m) =>
      m.id !== row.id &&
      m.counterpart === row.counterpart &&
      (m.kind === "reply" || (m.kind === "inbound" && keywordOf(m.body) === null)) &&
      Date.parse(m.at) <= at &&
      at - Date.parse(m.at) < REPLY_WINDOW_MS,
  );
}

/**
 * Whether this delivery's keyword reply is already on record, so Twilio's
 * retry is not counted twice against the client's texts. The reply is written
 * with the text's own time, and a retried text reads back its first row.
 * A read that fails records the reply, and never changes the answer.
 * Two retries running at the same moment are not covered.
 */
async function replyRecorded(slug: string, inbound: SmsMessageRow, deps: SmsWebhookDeps): Promise<boolean> {
  const rows = await deps.sms.messages(slug).catch(() => []);
  return rows.some((m) => m.kind === "keyword_reply" && m.counterpart === inbound.counterpart && Date.parse(m.at) === Date.parse(inbound.at));
}

/**
 * Whether this START is Twilio delivering an earlier one again after the
 * person has since texted STOP. Consent is stamped with the delivery's time,
 * so recording it again would undo that STOP. The first delivery's message
 * row says when the START really came; with no row (it died before writing
 * one) or a read that fails, the START is recorded as usual.
 */
async function startOvertakenByStop(slug: string, phone: E164, providerSid: string | null, deps: SmsWebhookDeps): Promise<boolean> {
  if (providerSid === null) return false;
  try {
    const first = (await deps.sms.messages(slug)).find((m) => m.providerSid === providerSid && m.counterpart === phone);
    if (!first) return false;
    const latest = await deps.sms.latestConsent(slug, phone);
    return latest?.event === "opt_out" && Date.parse(latest.at) > Date.parse(first.at);
  } catch {
    return false;
  }
}

/**
 * Issue #68: a keyword an owner texted to CustomerReady's own alert number.
 * Only for a delivery signed by the main account (never a client
 * subaccount) to a number that is no tracking number at all, from a mobile
 * registered for owner alerts. STOP turns alerts off for every business on
 * that mobile whatever the flags say; START needs GROWTH_SMS_ALERTS_LIVE;
 * HELP changes nothing. The reply is sent only once the CustomerReady
 * campaign is approved (`campaignApproved`); before that the change is
 * recorded and nothing is answered, as for a customer. Null when the
 * delivery is not an owner keyword, so the caller answers as before.
 */
async function ownerKeywordAnswer(to: string | null, from: string | null, accountSid: string | null, body: string, messageSid: string | null, deps: SmsWebhookDeps, onUnread: () => void): Promise<SmsWebhookAnswer | null> {
  const owners = deps.ownerAlerts;
  const keyword = keywordOf(body);
  if (!owners || keyword === null || !isE164(to) || !isE164(from)) return null;
  if (!accountSid || accountSid !== deps.env.TWILIO_ACCOUNT_SID) return null;
  const tracking = await deps.calls.numberByE164(to).catch((e: unknown) => {
    onUnread();
    throw e;
  });
  if (tracking !== null) return null;
  let applied;
  try {
    applied = await applyOwnerKeyword(from, keyword, owners, messageSid);
  } catch (e) {
    // A STOP neither saved nor recorded is not answered 200: the failure then shows at Twilio.
    if (keyword !== "stop" || !owners.live) throw e;
    console.error(`[sms] owner STOP lost: ${messageSid ?? "no message sid"}`);
    return plain(503, "Unavailable");
  }
  if (!applied) return null;
  const approved = await owners.seam.sender.campaignApproved({ kind: "platform" }).catch(() => false);
  return xml(approved ? messageTwiml(applied.reply) : emptyTwiml());
}

/** Twilio's NumMedia. Anything but a whole number in range is no media: a text is never refused over it. */
function mediaCountOf(value: string | null): number {
  const n = value !== null && /^\d{1,2}$/.test(value) ? Number(value) : 0;
  return n <= SMS_MEDIA_MAX ? n : 0;
}

export async function handleInboundSms(req: Req, deps: SmsWebhookDeps): Promise<SmsWebhookAnswer> {
  const v = await verified("sms", req, deps);
  if (!v.ok) return v.answer;
  const { field } = v;
  // A customer's STOP is not answered 200 when the number it was texted to could not be looked up.
  const stop = (deps.live || deps.ownerAlerts?.live === true) && keywordOf((field("Body") ?? "").slice(0, 1600)) === "stop";
  let unread = false;
  const onUnread = () => {
    unread = true;
  };
  const stopLost = () => {
    console.error(`[sms] STOP not handled, number lookup failed: ${field("MessageSid") ?? "no message sid"}`);
    return plain(503, "Unavailable");
  };
  try {
    const owner = await ownerKeywordAnswer(field("To"), field("From"), field("AccountSid"), (field("Body") ?? "").slice(0, 1600), field("MessageSid"), deps, onUnread);
    if (owner) return owner;
    // Customers' texts to tracking numbers are texting's (#12), and only while SMS_TEXT_BACK_LIVE is on.
    if (!deps.live) return xml(emptyTwiml());
    const number = await numberFor(field("To"), field("AccountSid"), deps, onUnread);
    if (stop && unread) return stopLost();
    const from = field("From");
    if (!number || !isE164(from)) return xml(emptyTwiml());
    const now = (deps.now ?? (() => new Date()))();
    const body = (field("Body") ?? "").slice(0, 1600);
    const keyword = keywordOf(body);
    const sid = field("MessageSid");
    const providerSid = sid && /^(SM|MM)[0-9a-f]{32}$/.test(sid) ? sid : null;
    // A START they have since taken back with STOP changes nothing and is not answered.
    if (keyword === "start" && (await startOvertakenByStop(number.slug, from, providerSid, deps))) return xml(emptyTwiml());
    // STOP and START are recorded first, whatever the tenant's plan or line
    // state, and before any other write can fail (compliance review, fix B).
    if (keyword === "stop") {
      const save = () => deps.sms.appendConsent(number.slug, { phone: from, event: "opt_out", source: "keyword_stop", evidence: body.trim() || "STOP", at: now });
      try {
        await save().catch(save);
      } catch {
        // Not answered 200: an unsaved STOP then shows as a failed delivery at Twilio.
        console.error(`[sms] customer STOP not saved: ${number.slug} ${providerSid ?? "no message sid"}`);
        return plain(503, "Unavailable");
      }
    }
    if (keyword === "start") await deps.sms.appendConsent(number.slug, { phone: from, event: "opt_in", source: "keyword_start", evidence: body.trim() || "START", at: now });
    const segments = Number.parseInt(field("NumSegments") ?? "", 10);
    const countPictures = deps.countPictures ?? SMS_PICTURE_COUNTING_LIVE;
    const inbound: NewMessage = {
      direction: "inbound",
      kind: "inbound",
      counterpart: from,
      businessNumber: number.e164,
      body,
      segments: Number.isInteger(segments) && segments > 0 ? segments : Math.max(1, smsSegments(body)),
      ...(countPictures ? { mediaCount: mediaCountOf(field("NumMedia")) } : {}),
      providerSid,
      at: now,
    };

    // A START is kept now, before the line can turn the delivery away: its row
    // is how a later redelivery is told apart from a new START (#711). The
    // write below reads this row back.
    if (keyword === "start" && providerSid !== null) await deps.sms.recordMessage(number.slug, inbound).catch(() => undefined);
    const tenant = await deps.tenant(number.slug);
    if (!tenant) return xml(emptyTwiml());
    const line = await sendingLine(tenant, deps);
    if (!line.ok && line.reason !== "not_registered") return xml(emptyTwiml());
    const received = await deps.sms.recordMessage(tenant.slug, inbound);

    let reply: string | null = null;
    if (keyword === "stop") {
      reply = stopReply(tenant.businessName);
    } else if (keyword === "start") {
      reply = startReply(tenant.businessName);
    } else if (keyword === "help") {
      reply = helpReply(tenant.businessName);
    } else {
      await deps.notifier.ownerInbound({ slug: tenant.slug, at: now }).catch(() => undefined);
      const alerts = deps.ownerAlerts?.live ? deps.ownerAlerts : null;
      // The alert's ref is the message SID; a delivery without a valid one alerts nobody.
      if (alerts && providerSid) {
        await openConversation(tenant.slug, received, deps)
          .then((open) => (open ? null : alertOnInboundText(tenant.slug, { messageSid: providerSid, from }, alerts)))
          .catch(() => null);
      }
    }
    // Before the campaign is approved a reply could not be delivered: the
    // consent change is recorded, and nothing is answered.
    if (reply !== null && !line.ok) reply = null;
    if (reply !== null && !(await replyRecorded(tenant.slug, received, deps))) {
      await deps.sms.recordMessage(tenant.slug, {
        direction: "outbound",
        kind: "keyword_reply",
        counterpart: from,
        businessNumber: number.e164,
        body: reply,
        segments: smsSegments(reply),
        providerSid: null,
        // The text's own time, not this delivery's: replyRecorded looks for it.
        at: new Date(received.at),
      });
    }
    // Usage after the fact, never awaited by the answer.
    void checkUsage(tenant.slug, "texts", {
      store: deps.sms,
      calls: (slug) => deps.calls.calls(slug),
      notifier: deps.notifier,
      subscription: tenant.subscription,
      timeZone: tenant.timeZone,
      now,
      countPictures,
    });
    return xml(reply === null ? emptyTwiml() : messageTwiml(reply));
  } catch {
    if (stop && unread) return stopLost();
    return xml(emptyTwiml());
  }
}

/**
 * Whether a missed call is offered a text, and the TwiML that offers it.
 * Null (no offer) unless every send rule could pass: texting is live and
 * approved for the tenant, the owner approved a text-back, the caller's
 * number is a US number, they have not opted out, and they have had no
 * text-back in the last 24 hours.
 */
export async function textBackOffer(call: CallRow, number: TrackingNumberRow, deps: SmsWebhookDeps): Promise<string | null> {
  try {
    if (call.status !== "missed" || !isE164(call.caller) || !deps.origin) return null;
    const tenant = await deps.tenant(number.slug);
    if (!tenant) return null;
    if (!(await textBackReadiness(tenant, deps)).ok) return null;
    const line = await sendingLine(tenant, deps);
    if (!line.ok || line.account.textBackTemplate === null) return null;
    const consent = await deps.sms.latestConsent(tenant.slug, call.caller);
    if (consent?.event === "opt_out") return null;
    const now = (deps.now ?? (() => new Date()))().getTime();
    const recent = (await deps.sms.messages(tenant.slug)).some((m) => m.counterpart === call.caller && m.kind === "text_back" && now - new Date(m.at).getTime() < TEXT_BACK_WINDOW_MS);
    if (recent) return null;
    // A landline, voip or unknown line is never offered a text (#68).
    if ((await lineTypeOf(call.caller, deps.lineType, tenant.slug)) !== "mobile") return null;
    return textBackOfferTwiml({ prompt: missedCallConsentText(tenant.businessName), actionUrl: `${deps.origin}${WEBHOOK_PATH}/textback` });
  } catch {
    return null;
  }
}

/**
 * The #11 dial callback's hook: a finished call counts toward call minutes
 * (checked after the fact, never awaited), and a missed one may be offered a
 * text. Returns the offer's TwiML, or null for #11's own hangup.
 *
 * The minutes check does not wait for texting: the callback only arrives
 * while CALL_TRACKING_LIVE is on, and calls can be forwarded (#68's Growth
 * number, Command's) with SMS_TEXT_BACK_LIVE off. Only the offer needs it.
 */
export async function onDialEnded(call: CallRow, number: TrackingNumberRow, deps: SmsWebhookDeps): Promise<string | null> {
  const tenant = await deps.tenant(number.slug).catch(() => null);
  if (tenant) {
    void checkUsage(tenant.slug, "call_minutes", {
      store: deps.sms,
      calls: (slug) => deps.calls.calls(slug),
      notifier: deps.notifier,
      subscription: tenant.subscription,
      timeZone: tenant.timeZone,
      now: (deps.now ?? (() => new Date()))(),
    });
  }
  return deps.live ? textBackOffer(call, number, deps) : null;
}

export async function handleTextBackKeypress(req: Req, deps: SmsWebhookDeps): Promise<SmsWebhookAnswer> {
  const v = await verified("textback", req, deps);
  if (!v.ok) return v.answer;
  const { field } = v;
  try {
    const number = await numberFor(field("To"), field("AccountSid"), deps);
    const caller = field("From");
    if (!number || !isE164(caller) || field("Digits") !== "1") return xml(sayHangupTwiml("Goodbye."));
    const tenant = await deps.tenant(number.slug);
    if (!tenant) return xml(sayHangupTwiml(KEYPRESS_NOT_SENT));
    if (!(await textBackReadiness(tenant, deps)).ok) return xml(sayHangupTwiml(KEYPRESS_NOT_SENT));
    const line = await sendingLine(tenant, deps);
    if (!line.ok || line.account.textBackTemplate === null) return xml(sayHangupTwiml(KEYPRESS_NOT_SENT));
    const prior = await deps.sms.latestConsent(tenant.slug, caller);
    // A keypress does not undo a STOP: only the person's own START does.
    if (prior?.event === "opt_out") return xml(sayHangupTwiml(KEYPRESS_OPTED_OUT));
    const now = (deps.now ?? (() => new Date()))();
    const heard = missedCallConsentText(tenant.businessName);
    await deps.sms.appendConsent(tenant.slug, { phone: caller, event: "opt_in", source: "call_keypress", evidence: heard, promptVersion: consentPromptVersion(heard), at: now });
    const sent = await sendText(tenant, { to: caller as E164, body: textBackBody(line.account.textBackTemplate), kind: "text_back" }, deps);
    return xml(sayHangupTwiml(sent.ok ? KEYPRESS_SENDING : KEYPRESS_NOT_SENT));
  } catch {
    return xml(sayHangupTwiml(KEYPRESS_NOT_SENT));
  }
}
