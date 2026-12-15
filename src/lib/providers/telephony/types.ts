/**
 * Telephony. ADR-0005 and ADR-0049 (issue #11, Command call tracking).
 *
 * Ours, not Twilio's: the app asks for a local number in an area code, buys
 * one, and answers calls with the markup in `./twiml`. Every Twilio call goes
 * through this directory; nothing outside it builds a Twilio URL, reads a
 * Twilio credential or speaks TwiML.
 *
 * Subaccounts (issue #12). Every call takes an optional `account`: the
 * Twilio account SID the number lives in. Omitted, the main account named by
 * TWILIO_ACCOUNT_SID. Issue #12 creates one subaccount per client under the
 * HoundStackISV account and passes its SID here; the main credentials may act
 * on a subaccount, so no per-client secret is stored. Creating or closing a
 * subaccount, passing number fees on, and releasing a number on cancel are
 * #12's, not this adapter's.
 */

/** A US number in E.164: `+1` and ten digits, area code first. */
export type E164 = `+1${string}`;

export interface AvailableNumber {
  readonly e164: E164;
}

export interface PurchasedNumber {
  /** Twilio's IncomingPhoneNumber SID, `PN` and 32 hex. */
  readonly sid: string;
  readonly e164: E164;
  /** The account SID the number was bought in. */
  readonly account: string;
}

export interface PurchaseRequest {
  readonly e164: E164;
  /** Where Twilio posts an incoming call: our voice webhook. */
  readonly voiceUrl: string;
  /** A label shown in the Twilio console. Never a person's name or number. */
  readonly friendlyName: string;
  readonly account?: string;
}

export interface TelephonyProvider {
  /** Local numbers that take voice calls in one area code. Empty when none. */
  searchLocalNumbers(args: { readonly areaCode: string; readonly limit?: number; readonly account?: string }): Promise<AvailableNumber[]>;
  /** Buys one number and points its voice webhook at us. Costs money: called only behind CALL_TRACKING_LIVE. */
  purchaseNumber(args: PurchaseRequest): Promise<PurchasedNumber>;
  /**
   * Gives a number just bought back to Twilio when the store did not save it.
   * Called only behind CALL_TRACKING_LIVE. Cancel teardown stays on
   * `SmsAccountProvider` and is still not called live.
   */
  releasePurchased(args: { readonly sid: string; readonly account: string }): Promise<void>;
}

/**
 * Issue #12: texting from the tenant's tracking number. One send call. The
 * adapter only speaks to Twilio; every rule about whether a text may go (the
 * flag, registration, suppression, consent, quiet hours) is checked by the
 * one app-side send path before this is reached, and again here for the flag.
 */
export interface SendSmsRequest {
  /** The account the sending number lives in (the tenant's subaccount). */
  readonly account: string;
  readonly from: E164;
  readonly to: E164;
  /** Plain text, at most SMS_BODY_MAX characters. */
  readonly body: string;
  /** Where Twilio posts delivery status. Optional. */
  readonly statusCallback?: string;
}

export interface SentSms {
  /** Twilio's Message SID, `SM` or `MM` and 32 hex. */
  readonly sid: string;
  /** Parts Twilio will bill, as Twilio counted them. */
  readonly segments: number;
}

export interface MessagingProvider {
  /** Sends one text. Costs money: called only behind SMS_TEXT_BACK_LIVE, and only by the app's send path. */
  sendSms(req: SendSmsRequest): Promise<SentSms>;
}

/** Twilio refuses a body longer than this. */
export const SMS_BODY_MAX = 1600;

/**
 * Issue #12, decided Oct 24 2026: one Twilio subaccount per client business
 * under the HoundStackISV parent (Twilio ISV architecture #1). Under it sit
 * the client's Secondary Customer Profile, secondary brand, one campaign,
 * one Messaging Service and the #11 tracking number. These are the account
 * lifecycle calls. In this build only the mock implements them; the Twilio
 * implementation refuses every one (`twilioSmsAccounts`), so nothing here can
 * create, close or release anything at Twilio. Brand and campaign
 * registration are not calls at all yet: their status is data
 * (`SMS_REGISTRATION_STATUSES` in the db provider).
 */
export interface SmsAccountProvider {
  /** The open subaccount whose friendly name is exactly this, or null. A read. */
  findSubaccount(args: { readonly friendlyName: string }): Promise<{ readonly accountSid: string } | null>;
  /** Creates the client's subaccount. Never called live in this build. */
  createSubaccount(args: { readonly friendlyName: string }): Promise<{ readonly accountSid: string }>;
  /** Releases a number from an account so its monthly fee stops. */
  releaseNumber(args: { readonly account: string; readonly numberSid: string }): Promise<void>;
  /** Deactivates the client's campaign so its monthly fee stops. */
  deactivateCampaign(args: { readonly account: string; readonly campaignSid: string }): Promise<void>;
  /** Closes the subaccount. Twilio keeps a closed account's records; it cannot be reopened. */
  closeSubaccount(args: { readonly accountSid: string }): Promise<void>;
}

/** What the carrier registration asks about the client's business. The tax ID is never stored or logged. */
export interface SmsRegistrationDetails {
  readonly legalName: string;
  readonly taxId: string;
  readonly street: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  readonly contactName: string;
  readonly businessEmail: string;
}

export interface SmsReviewState {
  readonly status: "pending" | "approved" | "rejected";
  readonly reason?: string;
}

/** The subaccount a thing sits in and the idempotency key it was made under. */
export interface SmsKeyed {
  readonly account: string;
  readonly key: string;
}

/**
 * Issue #12: registers a client's texting inside their subaccount. Never called
 * live in this build. Every create carries `key`, and each has a `find` that
 * reads by subaccount and key, so a create whose save failed is adopted and not
 * repeated. An adapter must be able to answer `find` for what it created.
 */
export interface SmsRegistrationProvider {
  findProfile(args: SmsKeyed): Promise<{ readonly profileSid: string } | null>;
  createProfile(args: SmsKeyed & { readonly details: SmsRegistrationDetails }): Promise<{ readonly profileSid: string }>;
  findBrand(args: SmsKeyed): Promise<{ readonly brandSid: string } | null>;
  createBrand(args: SmsKeyed & { readonly profileSid: string }): Promise<{ readonly brandSid: string }>;
  brandStatus(args: { readonly account: string; readonly brandSid: string }): Promise<SmsReviewState>;
  findMessagingService(args: SmsKeyed): Promise<{ readonly serviceSid: string } | null>;
  createMessagingService(args: SmsKeyed): Promise<{ readonly serviceSid: string }>;
  findCampaign(args: SmsKeyed): Promise<{ readonly campaignSid: string } | null>;
  createCampaign(args: SmsKeyed & { readonly brandSid: string; readonly serviceSid: string }): Promise<{ readonly campaignSid: string }>;
  campaignStatus(args: { readonly account: string; readonly campaignSid: string }): Promise<SmsReviewState>;
  findNumber(args: SmsKeyed): Promise<{ readonly numberSid: string; readonly e164: string } | null>;
  /** Buys one local number in the subaccount, with `key` as its friendly name. Costs money. */
  buyNumber(args: SmsKeyed & { readonly areaCode: string }): Promise<{ readonly numberSid: string; readonly e164: string }>;
  /** Whether this number is already in this Messaging Service. Read before and after an attach. */
  numberAttached(args: { readonly account: string; readonly serviceSid: string; readonly numberSid: string }): Promise<boolean>;
  attachNumber(args: { readonly account: string; readonly serviceSid: string; readonly numberSid: string }): Promise<void>;
}

export type TelephonyErrorKind =
  /** The feature's flag (CALL_TRACKING_LIVE, SMS_TEXT_BACK_LIVE) is false: refused before any credential is read or request made. */
  | "disabled"
  /** TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN missing or not the expected shape. */
  | "no_credentials"
  /** The input broke a rule before any request went out. */
  | "invalid_request"
  /** Twilio answered 4xx. */
  | "refused"
  /** Twilio answered 5xx, or the request never completed. */
  | "upstream"
  /** A 2xx whose body is not the shape we asked for. */
  | "malformed_response";

/**
 * The adapter's one error. It carries the operation and a kind, and at most
 * Twilio's numeric error code. Never a credential, a request body, a phone
 * number or Twilio's message text.
 */
export class TelephonyError extends Error {
  constructor(
    readonly kind: TelephonyErrorKind,
    readonly op: string,
    readonly twilioCode: number | null = null,
  ) {
    super(`telephony ${op}: ${kind}${twilioCode === null ? "" : ` (twilio ${twilioCode})`}`);
    this.name = "TelephonyError";
  }
}

/** `+1` and ten digits whose area code and exchange do not start with 0 or 1. */
export const E164_US = /^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/;

export function isE164(value: unknown): value is E164 {
  return typeof value === "string" && E164_US.test(value);
}

/** Ten digits (or eleven starting with 1) to E.164, or null. */
export function toE164(raw: string | null | undefined): E164 | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const out = `+1${ten}`;
  return isE164(out) ? out : null;
}
