import { TelephonyError, isE164, type E164 } from "./types";

/**
 * Issue #68 (ADR-0052): the seam owner alert texts go through.
 *
 * Owner alerts go out on CustomerReady's own campaign on the HoundStackISV
 * primary brand (The North Consulting LLC), the one channel here. Texts in a
 * client's own name (the missed-call "press 1" text, two-way texting) are
 * #12's and PR #158's, on their own send path; this seam never carries them.
 *
 * The real implementation (a Twilio Messages send on the CustomerReady
 * campaign) is supplied in place of `unwiredSmsSender()`.
 */

export type SmsChannel = { readonly kind: "platform" };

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
   * True only once the CustomerReady campaign or a verified CustomerReady
   * toll-free number is approved. Nothing sends while this is false (issue
   * #68: "No owner alerts send until the CustomerReady campaign or a verified
   * CustomerReady toll-free number is approved").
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
  if (req.channel.kind !== "platform") throw new TelephonyError("invalid_request", op);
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
export function fakeSmsSender(seed: { approved?: { platform?: boolean }; failSend?: boolean } = {}): SmsSender & {
  readonly sent: SmsSendRequest[];
} {
  const sent: SmsSendRequest[] = [];
  let n = 0;
  return {
    sent,
    async campaignApproved() {
      return seed.approved?.platform ?? true;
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
