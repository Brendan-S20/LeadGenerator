import { TWILIO_API_BASE, twilioRest, type TwilioOptions } from "./twilio";
import { TelephonyError } from "./types";
import { MESSAGE_SID_SHAPE, checkSmsRequest, type SmsSender } from "./sms";

/**
 * Issue #68: the real platform `SmsSender`, one Twilio Messages send on the
 * CustomerReady campaign (HoundStackISV primary brand), through the same
 * `twilioRest` core as every other Twilio call here.
 *
 * Env (names only; values are never in the repo):
 *   TWILIO_CR_MESSAGING_SERVICE_SID  MG + 32 hex: the messaging service the campaign is attached to.
 *   TWILIO_CR_CAMPAIGN_ID            the campaign's CM id (the one `campaignApproved` must see verified).
 *
 * `send` posts on the parent account (TWILIO_ACCOUNT_SID) with
 * `MessagingServiceSid` and no `From`: the service picks the sender. One
 * request, no retry; any refusal throws `TelephonyError`.
 *
 * `campaignApproved` is a read-only Twilio lookup, not an env marker: a marker
 * would stay true after Twilio suspends or fails the campaign, a lookup does
 * not. It reads
 *   GET https://messaging.twilio.com/v1/Services/{MG}/Compliance/Usa2p
 * and is true only when a listed campaign has the configured `campaign_id`
 * and `campaign_status` of `VERIFIED`. Anything else (missing env, bad shape,
 * HTTP error, network error, another status, no match) is false. It never
 * throws. The response shape is from Twilio's docs and has not been run
 * against the live API (no read access when this was written); the fail-closed
 * default means a wrong shape blocks sends rather than allowing them.
 */

export const CR_MESSAGING_SERVICE_ENV = "TWILIO_CR_MESSAGING_SERVICE_SID";
export const CR_CAMPAIGN_ID_ENV = "TWILIO_CR_CAMPAIGN_ID";
export const TWILIO_MESSAGING_API_BASE = "https://messaging.twilio.com/v1";

const SERVICE_SID = /^MG[0-9a-f]{32}$/;
const CAMPAIGN_ID = /^CM[0-9a-f]{6,32}$/i;

export function twilioCampaignSmsSender(options: Omit<TwilioOptions, "live"> = {}): SmsSender {
  const env = options.env ?? process.env;
  const { creds, call } = twilioRest({ ...options, live: true });

  function serviceSid(op: string): string {
    const sid = env[CR_MESSAGING_SERVICE_ENV];
    if (!sid || !SERVICE_SID.test(sid)) throw new TelephonyError("no_credentials", op);
    return sid;
  }

  return {
    async campaignApproved(channel) {
      const op = "sms.campaignApproved";
      try {
        if (channel.kind !== "platform") return false;
        const campaign = env[CR_CAMPAIGN_ID_ENV];
        if (!campaign || !CAMPAIGN_ID.test(campaign)) return false;
        const service = serviceSid(op);
        const c = creds(op);
        const res = (await call(op, c, `${TWILIO_MESSAGING_API_BASE}/Services/${service}/Compliance/Usa2p`, { method: "GET" })) as {
          compliance?: unknown;
        } | null;
        if (!res || !Array.isArray(res.compliance)) return false;
        return res.compliance.some((row) => {
          const r = row as { campaign_id?: unknown; campaign_status?: unknown } | null;
          return r?.campaign_id === campaign && r?.campaign_status === "VERIFIED";
        });
      } catch {
        return false;
      }
    },

    async send(request) {
      const op = "sms.send";
      checkSmsRequest(op, request);
      const service = serviceSid(op);
      const c = creds(op);
      const form = new URLSearchParams({ MessagingServiceSid: service, To: request.to, Body: request.body });
      const res = (await call(op, c, `${TWILIO_API_BASE}/Accounts/${c.sid}/Messages.json`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      })) as { sid?: unknown } | null;
      if (!res || typeof res.sid !== "string" || !MESSAGE_SID_SHAPE.test(res.sid)) throw new TelephonyError("malformed_response", op);
      return { messageSid: res.sid };
    },
  };
}
