import { smsSegments } from "./segments";
import {
  TelephonyError,
  type AvailableNumber,
  type E164,
  type MessagingProvider,
  type PurchasedNumber,
  type PurchaseRequest,
  type SendSmsRequest,
  type SentSms,
  type SmsAccountProvider,
  type TelephonyProvider,
} from "./types";

/**
 * An in-memory telephony provider for tests and local runs. It buys nothing
 * and calls nobody. `available` maps an area code to the numbers a search
 * returns; every purchase is recorded in `purchases`.
 */
export function fakeTelephony(seed: { available?: Record<string, readonly E164[]>; account?: string } = {}): TelephonyProvider & {
  readonly purchases: PurchaseRequest[];
  readonly searches: string[];
} {
  const purchases: PurchaseRequest[] = [];
  const searches: string[] = [];
  const available = seed.available ?? {};
  const account = seed.account ?? `AC${"0".repeat(32)}`;
  let n = 0;
  return {
    purchases,
    searches,
    async searchLocalNumbers({ areaCode, limit = 5 }): Promise<AvailableNumber[]> {
      searches.push(areaCode);
      return (available[areaCode] ?? []).slice(0, limit).map((e164) => ({ e164 }));
    },
    async purchaseNumber(req): Promise<PurchasedNumber> {
      if (purchases.some((p) => p.e164 === req.e164)) throw new TelephonyError("refused", "telephony.purchaseNumber", 21422);
      purchases.push(req);
      n += 1;
      return { sid: `PN${n.toString(16).padStart(32, "0")}`, e164: req.e164, account: req.account ?? account };
    },
  };
}

/**
 * Issue #12: an in-memory texting provider. It sends nothing; every request
 * lands in `sent`. `failNext` makes the next send refuse, to prove a failed
 * send records nothing billable.
 */
export function fakeMessaging(): MessagingProvider & { readonly sent: SendSmsRequest[]; failNext: boolean } {
  const sent: SendSmsRequest[] = [];
  let n = 0;
  const me = {
    sent,
    failNext: false,
    async sendSms(req: SendSmsRequest): Promise<SentSms> {
      if (me.failNext) {
        me.failNext = false;
        throw new TelephonyError("refused", "telephony.sendSms", 21610);
      }
      sent.push(req);
      n += 1;
      return { sid: `SM${n.toString(16).padStart(32, "e")}`, segments: smsSegments(req.body) };
    },
  };
  return me;
}

/** Issue #12: the subaccount lifecycle, in memory. Every call is recorded in order in `calls`. */
export function fakeSmsAccounts(): SmsAccountProvider & { readonly calls: string[]; readonly open: Set<string> } {
  const calls: string[] = [];
  const open = new Set<string>();
  let n = 0;
  return {
    calls,
    open,
    async createSubaccount({ friendlyName }) {
      n += 1;
      const accountSid = `AC${(0xb00 + n).toString(16).padStart(32, "0")}`;
      calls.push(`create:${friendlyName}`);
      open.add(accountSid);
      return { accountSid };
    },
    async releaseNumber({ account, numberSid }) {
      calls.push(`release:${account}:${numberSid}`);
    },
    async deactivateCampaign({ account, campaignSid }) {
      calls.push(`deactivate:${account}:${campaignSid}`);
    },
    async closeSubaccount({ accountSid }) {
      calls.push(`close:${accountSid}`);
      open.delete(accountSid);
    },
  };
}
