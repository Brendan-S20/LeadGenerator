import type { SmsKeyed, SmsRegistrationProvider, SmsReviewState } from "./types";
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
  const byName = new Map<string, string>();
  let n = 0;
  return {
    calls,
    open,
    // A read, so it is not in `calls`, which lists what changed something.
    async findSubaccount({ friendlyName }) {
      const accountSid = byName.get(friendlyName);
      return accountSid !== undefined && open.has(accountSid) ? { accountSid } : null;
    },
    async createSubaccount({ friendlyName }) {
      n += 1;
      const accountSid = `AC${(0xb00 + n).toString(16).padStart(32, "0")}`;
      calls.push(`create:${friendlyName}`);
      open.add(accountSid);
      byName.set(friendlyName, accountSid);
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

/** Registration without a carrier. `brand` and `campaign` set what the reviews answer. `calls` lists creates, reviews and attaches, not reads. A number already in the service is refused. */
export function fakeSmsRegistration(): SmsRegistrationProvider & { readonly calls: string[]; brand: SmsReviewState; campaign: SmsReviewState } {
  const calls: string[] = [];
  const held = new Map<string, string>();
  let n = 0;
  const sid = (prefix: string) => `${prefix}${(++n).toString(16).padStart(32, "0")}`;
  const make = (kind: string, prefix: string, { account, key }: SmsKeyed) => {
    calls.push(kind);
    const made = sid(prefix);
    held.set(`${kind}:${account}:${key}`, made);
    return made;
  };
  const found = (kind: string, { account, key }: SmsKeyed) => held.get(`${kind}:${account}:${key}`) ?? null;
  const numbers = new Map<string, string>();
  const attached = new Set<string>();
  const fake = {
    calls,
    brand: { status: "approved" } as SmsReviewState,
    campaign: { status: "pending" } as SmsReviewState,
    async findProfile(k: SmsKeyed) {
      const profileSid = found("profile", k);
      return profileSid === null ? null : { profileSid };
    },
    async createProfile(k: SmsKeyed) {
      return { profileSid: make("profile", "BU", k) };
    },
    async findBrand(k: SmsKeyed) {
      const brandSid = found("brand", k);
      return brandSid === null ? null : { brandSid };
    },
    async createBrand(k: SmsKeyed) {
      return { brandSid: make("brand", "BN", k) };
    },
    async brandStatus() {
      calls.push("brandStatus");
      return fake.brand;
    },
    async findMessagingService(k: SmsKeyed) {
      const serviceSid = found("service", k);
      return serviceSid === null ? null : { serviceSid };
    },
    async createMessagingService(k: SmsKeyed) {
      return { serviceSid: make("service", "MG", k) };
    },
    async findCampaign(k: SmsKeyed) {
      const campaignSid = found("campaign", k);
      return campaignSid === null ? null : { campaignSid };
    },
    async createCampaign(k: SmsKeyed) {
      return { campaignSid: make("campaign", "QE", k) };
    },
    async campaignStatus() {
      calls.push("campaignStatus");
      return fake.campaign;
    },
    async findNumber(k: SmsKeyed) {
      const numberSid = found("buy", k);
      return numberSid === null ? null : { numberSid, e164: numbers.get(numberSid)! };
    },
    async buyNumber(k: SmsKeyed & { readonly areaCode: string }) {
      const numberSid = make("buy", "PN", k);
      const e164 = `+1${k.areaCode}5550142`;
      numbers.set(numberSid, e164);
      return { numberSid, e164 };
    },
    async numberAttached({ account, serviceSid, numberSid }: Parameters<SmsRegistrationProvider["numberAttached"]>[0]) {
      return attached.has(`${account}:${serviceSid}:${numberSid}`);
    },
    async attachNumber({ account, serviceSid, numberSid }: Parameters<SmsRegistrationProvider["attachNumber"]>[0]) {
      const key = `${account}:${serviceSid}:${numberSid}`;
      if (attached.has(key)) throw new TelephonyError("refused", "telephony.attachNumber");
      attached.add(key);
      calls.push("attach");
    },
  };
  return fake;
}
