import {
  SMS_BODY_MAX,
  TelephonyError,
  isE164,
  type AvailableNumber,
  type MessagingProvider,
  type PurchasedNumber,
  type SentSms,
  type SmsAccountProvider,
  type SmsRegistrationProvider,
  type TelephonyProvider,
} from "./types";

/**
 * Twilio's REST API over `fetch`, no SDK (ADR-0005). Three number calls:
 *
 *   GET    /2010-04-01/Accounts/{sid}/AvailablePhoneNumbers/US/Local.json
 *   POST   /2010-04-01/Accounts/{sid}/IncomingPhoneNumbers.json
 *   DELETE /2010-04-01/Accounts/{sid}/IncomingPhoneNumbers/{numberSid}.json
 *
 * HTTP basic auth with TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN, read from the
 * environment at call time and nowhere else. No credential is in the repo, in
 * a log line or in an error. `{sid}` is the account the number lives in: the
 * main account, or a #12 subaccount the main credentials act on.
 *
 * Issue #12 also asks for a subaccount's webhook signing token through the
 * same core (`twilioSubaccountTokens`, GET /Accounts/{sub}.json).
 *
 * Issue #12 adds a third, through the same core and the same credentials
 * (`twilioMessaging`), so there is one Twilio client in the codebase:
 *
 *   POST /2010-04-01/Accounts/{sid}/Messages.json
 *
 * Dark by construction: built with `live: false` (CALL_TRACKING_LIVE), every
 * method refuses with `disabled` before it reads a credential or makes a
 * request (SMS_TEXT_BACK_LIVE for messaging). Tests pass a mock `fetch`;
 * nothing in the suite reaches Twilio.
 */

export const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";
const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
const NUMBER_SID = /^PN[0-9a-f]{32}$/;
const AREA_CODE = /^[2-9][0-9]{2}$/;
const MESSAGE_SID = /^(SM|MM)[0-9a-f]{32}$/;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface TwilioOptions {
  /** The feature's flag: CALL_TRACKING_LIVE for numbers, SMS_TEXT_BACK_LIVE for texts. False refuses everything. */
  readonly live: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: Fetch;
}

interface Creds {
  readonly sid: string;
  readonly token: string;
}

/** The shared core: credentials at call time, the account in the path, one error shape. */
export function twilioRest(options: TwilioOptions) {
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

  return { creds, accountOf, call };
}

export function twilioTelephony(options: TwilioOptions): TelephonyProvider {
  const { creds, accountOf, call } = twilioRest(options);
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

    async releasePurchased({ sid, account }) {
      const op = "telephony.releasePurchased";
      const c = creds(op);
      if (!NUMBER_SID.test(sid)) throw new TelephonyError("invalid_request", op);
      const acct = accountOf(op, c, account);
      await call(op, c, `${TWILIO_API_BASE}/Accounts/${acct}/IncomingPhoneNumbers/${sid}.json`, { method: "DELETE" });
    },
  };
}

/** Issue #12: texts through the same core. `live` is SMS_TEXT_BACK_LIVE. */
export function twilioMessaging(options: TwilioOptions): MessagingProvider {
  const { creds, accountOf, call } = twilioRest(options);
  return {
    async sendSms({ account, from, to, body, statusCallback }) {
      const op = "telephony.sendSms";
      const c = creds(op);
      if (!isE164(from) || !isE164(to) || from === to || typeof body !== "string" || body.trim().length < 1 || body.length > SMS_BODY_MAX) {
        throw new TelephonyError("invalid_request", op);
      }
      if (statusCallback !== undefined && !/^https:\/\//.test(statusCallback)) throw new TelephonyError("invalid_request", op);
      const acct = accountOf(op, c, account);
      const form = new URLSearchParams({ From: from, To: to, Body: body });
      if (statusCallback !== undefined) form.set("StatusCallback", statusCallback);
      const res = (await call(op, c, `${TWILIO_API_BASE}/Accounts/${acct}/Messages.json`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      })) as { sid?: unknown; num_segments?: unknown } | null;
      const segments = Number.parseInt(String(res?.num_segments ?? ""), 10);
      if (!res || typeof res.sid !== "string" || !MESSAGE_SID.test(res.sid) || !Number.isInteger(segments) || segments < 1) {
        throw new TelephonyError("malformed_response", op);
      }
      const out: SentSms = { sid: res.sid, segments };
      return out;
    },
  };
}

export interface SubaccountTokens {
  /** The subaccount's auth token, or null for anything short of a clean answer. Never throws. */
  authToken(subaccountSid: string): Promise<string | null>;
}

/** How long a looked-up token is kept in memory. A rotated token is picked up within this window. */
export const SUBACCOUNT_TOKEN_TTL_MS = 10 * 60 * 1000;
const SUBACCOUNT_TOKEN_CACHE_MAX = 500;

/**
 * Issue #12 / #68: the auth token Twilio signs a client subaccount's webhook
 * deliveries with, asked of Twilio with the main credentials:
 *
 *   GET /2010-04-01/Accounts/{subaccountSid}.json
 *
 * Twilio answers a parent account's request for its own subaccount with that
 * subaccount's `auth_token`. The answer is used only when it is that exact
 * subaccount, owned by our main account, and active; anything else (the
 * flag off, no main credentials, a network or HTTP error, another owner, a
 * suspended or closed subaccount, a malformed body) is null, so the delivery
 * is refused (fail closed). Nothing is written anywhere: the token lives
 * only in this process's memory for SUBACCOUNT_TOKEN_TTL_MS. It is never
 * logged, returned in a response, or part of an error.
 */
export function twilioSubaccountTokens(options: TwilioOptions & { readonly now?: () => number }): SubaccountTokens {
  const { creds, call } = twilioRest(options);
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, { token: string; until: number }>();
  return {
    async authToken(subaccountSid) {
      const op = "telephony.subaccountToken";
      if (!ACCOUNT_SID.test(subaccountSid)) return null;
      const hit = cache.get(subaccountSid);
      if (hit && hit.until > now()) return hit.token;
      cache.delete(subaccountSid);
      try {
        const c = creds(op);
        if (subaccountSid === c.sid) return null;
        const body = (await call(op, c, `${TWILIO_API_BASE}/Accounts/${subaccountSid}.json`, { method: "GET" })) as {
          sid?: unknown;
          owner_account_sid?: unknown;
          status?: unknown;
          auth_token?: unknown;
        } | null;
        if (
          !body ||
          body.sid !== subaccountSid ||
          body.owner_account_sid !== c.sid ||
          body.status !== "active" ||
          typeof body.auth_token !== "string" ||
          body.auth_token.length < 16
        ) {
          return null;
        }
        if (cache.size >= SUBACCOUNT_TOKEN_CACHE_MAX) cache.delete(cache.keys().next().value as string);
        cache.set(subaccountSid, { token: body.auth_token, until: now() + SUBACCOUNT_TOKEN_TTL_MS });
        return body.auth_token;
      } catch {
        return null;
      }
    },
  };
}

/**
 * Issue #12: the subaccount lifecycle against Twilio. Not built for live use
 * in this PR: every method refuses with `disabled` whatever the flags say,
 * before a credential is read. Creating and closing subaccounts, releasing
 * numbers and deactivating campaigns go live only in a later reviewed change,
 * after the HoundStackISV primary profile and brand exist (Twilio Console
 * check, Oct 24 2026: they do not yet).
 */
export function twilioSmsAccounts(): SmsAccountProvider {
  const refuse = (op: string) => async (): Promise<never> => {
    throw new TelephonyError("disabled", op);
  };
  return {
    findSubaccount: refuse("telephony.findSubaccount"),
    createSubaccount: refuse("telephony.createSubaccount"),
    releaseNumber: refuse("telephony.releaseNumber"),
    deactivateCampaign: refuse("telephony.deactivateCampaign"),
    closeSubaccount: refuse("telephony.closeSubaccount"),
  };
}

/** Issue #12: refuses every registration call. A real adapter is its own reviewed change. */
export function twilioSmsRegistration(): SmsRegistrationProvider {
  const refuse = (op: string) => async (): Promise<never> => {
    throw new TelephonyError("disabled", op);
  };
  return {
    findProfile: refuse("telephony.findProfile"),
    createProfile: refuse("telephony.createProfile"),
    findBrand: refuse("telephony.findBrand"),
    createBrand: refuse("telephony.createBrand"),
    brandStatus: refuse("telephony.brandStatus"),
    findMessagingService: refuse("telephony.findMessagingService"),
    createMessagingService: refuse("telephony.createMessagingService"),
    findCampaign: refuse("telephony.findCampaign"),
    createCampaign: refuse("telephony.createCampaign"),
    campaignStatus: refuse("telephony.campaignStatus"),
    findNumber: refuse("telephony.findNumber"),
    buyNumber: refuse("telephony.buyNumber"),
    numberAttached: refuse("telephony.numberAttached"),
    attachNumber: refuse("telephony.attachNumber"),
  };
}
