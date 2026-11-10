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
   * Issue #68: what kind of line a number is, from Twilio Lookup's line type
   * intelligence. Read before the missed-call instant reply so a landline is
   * never texted. Costs a fraction of a cent: called only behind the flags.
   */
  lookupLineType(args: { readonly e164: E164 }): Promise<LineType>;
  // Release on cancel is issue #12's teardown. When it lands, a
  // `releaseNumber({ sid, account })` joins this interface; nothing here
  // deletes a number today.
}

/**
 * A line as Lookup reports it, folded to what the reply needs. `mobile` and
 * `voip` (Twilio's nonFixedVoip) take texts; `landline` (and fixedVoip, which
 * usually cannot) and `other` (toll free, pager, unknown) never get one.
 */
export type LineType = "mobile" | "voip" | "landline" | "other";

export function textable(line: LineType): boolean {
  return line === "mobile" || line === "voip";
}

export type TelephonyErrorKind =
  /** CALL_TRACKING_LIVE is false: refused before any credential is read or request made. */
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
