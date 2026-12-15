import { twilioRest, type TwilioOptions } from "./twilio";
import { E164_US, TelephonyError, type E164 } from "./types";

/**
 * Issue #68 / #12: what kind of line a caller's number is, from Twilio Lookup
 * v2 (Line Type Intelligence). Each request bills, so it is built behind its
 * own flag (SMS_LINE_LOOKUP_LIVE) and refuses with `disabled` before a
 * credential is read while that is false. A good answer is remembered for a
 * day, so the offer and the send of one missed call ask once per process.
 *
 * Every request that is not answered from that memory first takes a slot from
 * `reserve` (a daily spending cap, `sms/lookup-cap.ts`), before the request
 * goes out. `reserve` is required, so this adapter cannot be built without a
 * cap. No slot, or a `reserve` that throws, answers `unknown` with no request.
 */
export const TWILIO_LOOKUP_BASE = "https://lookups.twilio.com/v2";
export const LINE_LOOKUP_TIMEOUT_MS = 3_000;
export const LINE_LOOKUP_CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1_000;

export type CarrierLineType = "mobile" | "landline" | "voip" | "unknown";

/** Twilio's `line_type_intelligence.type`. Every value not listed here is `unknown`. */
const TYPES: Readonly<Record<string, CarrierLineType>> = {
  mobile: "mobile",
  landline: "landline",
  fixedVoip: "voip",
  nonFixedVoip: "voip",
};

export interface LineTypeOptions extends TwilioOptions {
  readonly now?: () => number;
  /** Takes one paid-lookup slot for this tenant slug, or answers false. Called before every request. */
  readonly reserve: (tenant: string) => Promise<boolean>;
}

export function twilioLineType(options: LineTypeOptions): { lookup(phone: E164, tenant: string): Promise<CarrierLineType> } {
  const { creds, call } = twilioRest(options);
  const now = options.now ?? Date.now;
  const seen = new Map<string, { type: CarrierLineType; until: number }>();
  return {
    async lookup(phone, tenant) {
      const op = "telephony.lineType";
      const c = creds(op);
      if (!E164_US.test(phone)) throw new TelephonyError("invalid_request", op);
      const hit = seen.get(phone);
      if (hit && hit.until > now()) return hit.type;
      // Reserved before the request, and never given back: a timeout or an error may still bill.
      if (!(await options.reserve(tenant).catch(() => false))) return "unknown";
      const body = (await call(op, c, `${TWILIO_LOOKUP_BASE}/PhoneNumbers/${encodeURIComponent(phone)}?Fields=line_type_intelligence`, {
        method: "GET",
        signal: AbortSignal.timeout(LINE_LOOKUP_TIMEOUT_MS),
      })) as { line_type_intelligence?: { type?: unknown } | null } | null;
      const answer = body?.line_type_intelligence?.type;
      // No answer (a carrier error comes back as a null type) is not remembered, so a later call asks again.
      if (typeof answer !== "string") return "unknown";
      const type = Object.hasOwn(TYPES, answer) ? TYPES[answer]! : "unknown";
      if (seen.size >= CACHE_MAX) seen.clear();
      seen.set(phone, { type, until: now() + LINE_LOOKUP_CACHE_MS });
      return type;
    },
  };
}
