import type { SmsRegistrationProvider, SmsReviewState } from "./types";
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
 * returns; every purchase is recorded in `purchases` while it is still held.
 */
export function fakeTelephony(seed: { available?: Record<string, readonly E164[]>; account?: string } = {}): TelephonyProvider & {
  readonly purchases: PurchaseRequest[];
  readonly searches: string[];
  readonly released: string[];
} {
  const purchases: PurchaseRequest[] = [];
  const searches: string[] = [];
  const released: string[] = [];
  const held = new Map<string, PurchaseRequest>();
  const available = seed.available ?? {};
  const account = seed.account ?? `AC${"0".repeat(32)}`;
  let n = 0;
  return {
    purchases,
    searches,
    released,
    async searchLocalNumbers({ areaCode, limit = 5 }): Promise<AvailableNumber[]> {
      searches.push(areaCode);
      return (available[areaCode] ?? []).slice(0, limit).map((e164) => ({ e164 }));
    },
    async purchaseNumber(req): Promise<PurchasedNumber> {
      if ([...held.values()].some((p) => p.e164 === req.e164)) throw new TelephonyError("refused", "telephony.purchaseNumber", 21422);
      n += 1;
      const sid = `PN${n.toString(16).padStart(32, "0")}`;
      purchases.push(req);
      held.set(sid, req);
      return { sid, e164: req.e164, account: req.account ?? account };
    },
    async releasePurchased({ sid }) {
      const req = held.get(sid);
      if (!req) return;
      held.delete(sid);
      const i = purchases.lastIndexOf(req);
      if (i >= 0) purchases.splice(i, 1);
      released.push(sid);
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

/** Registration without a carrier. `brand` and `campaign` set what the reviews answer. */
export function fakeSmsRegistration(): SmsRegistrationProvider & { readonly calls: string[]; brand: SmsReviewState; campaign: SmsReviewState } {
  const calls: string[] = [];
  let n = 0;
  const sid = (prefix: string) => `${prefix}${(++n).toString(16).padStart(32, "0")}`;
  const fake = {
    calls,
    brand: { status: "approved" } as SmsReviewState,
    campaign: { status: "pending" } as SmsReviewState,
    async createProfile() {
      calls.push("profile");
      return { profileSid: sid("BU") };
    },
    async createBrand() {
      calls.push("brand");
      return { brandSid: sid("BN") };
    },
    async brandStatus() {
      calls.push("brandStatus");
      return fake.brand;
    },
    async createMessagingService() {
      calls.push("service");
      return { serviceSid: sid("MG") };
    },
    async createCampaign() {
      calls.push("campaign");
      return { campaignSid: sid("QE") };
    },
    async campaignStatus() {
      calls.push("campaignStatus");
      return fake.campaign;
    },
    async buyNumber({ areaCode }: { readonly areaCode: string }) {
      calls.push("buy");
      return { numberSid: sid("PN"), e164: `+1${areaCode}5550142` };
    },
    async attachNumber() {
      calls.push("attach");
    },
  };
  return fake;
}
