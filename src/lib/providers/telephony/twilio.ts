import { TelephonyError, isE164, type AvailableNumber, type LineType, type PurchasedNumber, type TelephonyProvider } from "./types";

/**
 * Twilio's REST API over `fetch`, no SDK (ADR-0005). Three calls:
 *
 *   GET  /2010-04-01/Accounts/{sid}/AvailablePhoneNumbers/US/Local.json
 *   POST /2010-04-01/Accounts/{sid}/IncomingPhoneNumbers.json
 *   GET  lookups.twilio.com/v2/PhoneNumbers/{e164}?Fields=line_type_intelligence  (issue #68)
 *
 * HTTP basic auth with TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN, read from the
 * environment at call time and nowhere else. No credential is in the repo, in
 * a log line or in an error. `{sid}` is the account the number lives in: the
 * main account, or a #12 subaccount the main credentials act on.
 *
 * Dark by construction: built with `live: false` (CALL_TRACKING_LIVE), every
 * method refuses with `disabled` before it reads a credential or makes a
 * request. Tests pass a mock `fetch`; nothing in the suite reaches Twilio.
 */

export const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";
/** Lookup v2 (issue #68): line type intelligence before a missed-call reply. */
export const TWILIO_LOOKUP_BASE = "https://lookups.twilio.com/v2/PhoneNumbers";
const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
const NUMBER_SID = /^PN[0-9a-f]{32}$/;
const AREA_CODE = /^[2-9][0-9]{2}$/;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface TwilioOptions {
  /** CALL_TRACKING_LIVE. False refuses everything. */
  readonly live: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: Fetch;
}

interface Creds {
  readonly sid: string;
  readonly token: string;
}

export function twilioTelephony(options: TwilioOptions): TelephonyProvider {
  const env = options.env ?? process.env;
  const doFetch: Fetch = options.fetch ?? ((input, init) => fetch(input, init));

  function creds(op: string): Creds {
    if (!options.live) throw new TelephonyError("disabled", op);
    const sid = env.TWILIO_ACCOUNT_SID;
    const token = env.TWILIO_AUTH_TOKEN;
    if (!sid || !ACCOUNT_SID.test(sid) || !token || token.length < 16) throw new TelephonyError("no_credentials", op);
    return { sid, token };
  }

  function accountOf(op: string, c: Creds, account: string | undefined): string {
    if (account === undefined) return c.sid;
    if (!ACCOUNT_SID.test(account)) throw new TelephonyError("invalid_request", op);
    return account;
  }

  async function call(op: string, c: Creds, url: string, init: RequestInit): Promise<unknown> {
    const auth = Buffer.from(`${c.sid}:${c.token}`).toString("base64");
    let res: Response;
    try {
      res = await doFetch(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Basic ${auth}`, accept: "application/json" } });
    } catch {
      throw new TelephonyError("upstream", op);
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const code = typeof (body as { code?: unknown } | null)?.code === "number" ? (body as { code: number }).code : null;
      throw new TelephonyError(res.status >= 500 ? "upstream" : "refused", op, code);
    }
    return body;
  }

  return {
    async searchLocalNumbers({ areaCode, limit = 5, account }) {
      const op = "telephony.searchLocalNumbers";
      const c = creds(op);
      if (!AREA_CODE.test(areaCode) || !Number.isInteger(limit) || limit < 1 || limit > 20) throw new TelephonyError("invalid_request", op);
      const acct = accountOf(op, c, account);
      const q = new URLSearchParams({ AreaCode: areaCode, VoiceEnabled: "true", PageSize: String(limit) });
      const body = await call(op, c, `${TWILIO_API_BASE}/Accounts/${acct}/AvailablePhoneNumbers/US/Local.json?${q}`, { method: "GET" });
      const list = (body as { available_phone_numbers?: unknown } | null)?.available_phone_numbers;
      if (!Array.isArray(list)) throw new TelephonyError("malformed_response", op);
      const out: AvailableNumber[] = [];
      for (const item of list) {
        const n = (item as { phone_number?: unknown } | null)?.phone_number;
        if (isE164(n)) out.push({ e164: n });
      }
      return out;
    },

    async purchaseNumber({ e164, voiceUrl, friendlyName, account }) {
      const op = "telephony.purchaseNumber";
      const c = creds(op);
      if (!isE164(e164) || !/^https:\/\//.test(voiceUrl) || friendlyName.length < 1 || friendlyName.length > 64) {
        throw new TelephonyError("invalid_request", op);
      }
      const acct = accountOf(op, c, account);
      const form = new URLSearchParams({ PhoneNumber: e164, VoiceUrl: voiceUrl, VoiceMethod: "POST", FriendlyName: friendlyName });
      const body = (await call(op, c, `${TWILIO_API_BASE}/Accounts/${acct}/IncomingPhoneNumbers.json`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      })) as { sid?: unknown; phone_number?: unknown; account_sid?: unknown } | null;
      if (!body || typeof body.sid !== "string" || !NUMBER_SID.test(body.sid) || !isE164(body.phone_number) || typeof body.account_sid !== "string") {
        throw new TelephonyError("malformed_response", op);
      }
      const out: PurchasedNumber = { sid: body.sid, e164: body.phone_number, account: body.account_sid };
      return out;
    },

    async lookupLineType({ e164 }) {
      const op = "telephony.lookupLineType";
      const c = creds(op);
      if (!isE164(e164)) throw new TelephonyError("invalid_request", op);
      const body = (await call(op, c, `${TWILIO_LOOKUP_BASE}/${encodeURIComponent(e164)}?Fields=line_type_intelligence`, { method: "GET" })) as {
        line_type_intelligence?: { type?: unknown } | null;
      } | null;
      const type = body?.line_type_intelligence?.type;
      if (body === null || typeof body !== "object" || !("line_type_intelligence" in body)) throw new TelephonyError("malformed_response", op);
      return foldLineType(typeof type === "string" ? type : null);
    },
  };
}

/** Twilio's line type names, folded (see `LineType`). */
export function foldLineType(type: string | null): LineType {
  if (type === "mobile") return "mobile";
  if (type === "nonFixedVoip") return "voip";
  if (type === "landline" || type === "fixedVoip") return "landline";
  return "other";
}
