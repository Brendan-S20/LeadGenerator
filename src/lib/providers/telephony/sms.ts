import { TelephonyError, isE164, type E164 } from "./types";

/**
 * Issue #68 (ADR-0050): the seam every text this app sends goes through.
 *
 * Issue #12 owns the real sending path: the HoundStackISV account, one
 * subaccount per client, the primary-brand CustomerReady campaign for owner
 * alerts, each client's secondary-brand 10DLC campaign for its own replies,
 * suppression, STOP, HELP and START, and metering. #68 does not build any of
 * that. It writes against this interface, and #12 supplies the
 * implementation (`SmsSender`) in place of `unwiredSmsSender()`.
 *
 * Two channels, never mixed (the Oct 24 decision on issue #68):
 *
 *   platform  CustomerReady's own campaign on the primary brand, The North
 *             Consulting LLC. Owner alerts and their confirmation text.
 *   client    one client's secondary brand, sent from its tracking number in
 *             its own subaccount. The missed-call instant reply.
 */

export type SmsChannel =
  | { readonly kind: "platform" }
  | {
      readonly kind: "client";
      readonly slug: string;
      /** The Twilio account the tracking number lives in (the client's #12 subaccount). */
      readonly account: string;
      /** The tracking number the reply is sent from. */
      readonly from: E164;
    };

export interface SmsSendRequest {
  readonly channel: SmsChannel;
  readonly to: E164;
  readonly body: string;
}

export interface SmsSendResult {
  /** The provider's message SID (`SM` and 32 hex), recorded beside the send. */
  readonly messageSid: string;
}

export interface SmsSender {
  /**
   * True only once the campaign behind the channel is approved: the
   * CustomerReady campaign or verified toll-free number for `platform`, the
   * client's own 10DLC brand and campaign for `client`. Nothing sends while
   * this is false (issue #68: "No owner alerts send until the CustomerReady
   * campaign ... is approved", "No replies send for a business until its own
   * 10DLC brand and campaign are approved").
   */
  campaignApproved(channel: SmsChannel): Promise<boolean>;
  /** Sends one text. Throws `TelephonyError` on any refusal. */
  send(request: SmsSendRequest): Promise<SmsSendResult>;
}

/** Text the alert and reply copy never exceeds: two GSM segments. */
export const SMS_BODY_MAX = 306;
export const MESSAGE_SID_SHAPE = /^SM[0-9a-f]{32}$/;

/** Checks a request before any sender sees it. Throws `invalid_request`. */
export function checkSmsRequest(op: string, req: SmsSendRequest): void {
  if (!isE164(req.to)) throw new TelephonyError("invalid_request", op);
  if (typeof req.body !== "string" || req.body.trim().length === 0 || req.body.length > SMS_BODY_MAX) throw new TelephonyError("invalid_request", op);
  if (req.channel.kind === "client" && (!isE164(req.channel.from) || !/^AC[0-9a-f]{32}$/.test(req.channel.account) || req.channel.slug.length === 0)) {
    throw new TelephonyError("invalid_request", op);
  }
}

/**
 * The sender until #12 lands: no campaign is approved and every send refuses
 * with `disabled`. Callers check `campaignApproved` first, so in practice
 * nothing reaches `send`; the refusal is the second lock.
 */
export function unwiredSmsSender(): SmsSender {
  return {
    async campaignApproved() {
      return false;
    },
    async send() {
      throw new TelephonyError("disabled", "sms.send");
    },
  };
}

/** An in-memory sender for tests. Sends nothing; records every request. */
export function fakeSmsSender(seed: { approved?: { platform?: boolean; client?: boolean }; failSend?: boolean } = {}): SmsSender & {
  readonly sent: SmsSendRequest[];
} {
  const sent: SmsSendRequest[] = [];
  let n = 0;
  return {
    sent,
    async campaignApproved(channel) {
      return channel.kind === "platform" ? (seed.approved?.platform ?? true) : (seed.approved?.client ?? true);
    },
    async send(req) {
      checkSmsRequest("sms.send", req);
      if (seed.failSend) throw new TelephonyError("upstream", "sms.send");
      sent.push(req);
      n += 1;
      return { messageSid: `SM${n.toString(16).padStart(32, "0")}` };
    },
  };
}
