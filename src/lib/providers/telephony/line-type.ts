import { twilioRest, type TwilioOptions } from "./twilio";
import { E164_US, TelephonyError, type E164 } from "./types";

/**
 * Issue #68 / #12: what kind of line a caller's number is, from Twilio Lookup
 * v2 (Line Type Intelligence). Each request bills, so it is built behind its
 * own flag (SMS_LINE_LOOKUP_LIVE) and refuses with `disabled` before a
 * credential is read while that is false. A good answer is remembered for a
 * day, so the offer and the send of one missed call ask once per process.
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

export function twilioLineType(options: TwilioOptions & { readonly now?: () => number }): { lookup(phone: E164): Promise<CarrierLineType> } {
  const { creds, call } = twilioRest(options);
  const now = options.now ?? Date.now;
  const seen = new Map<string, { type: CarrierLineType; until: number }>();
  return {
    async lookup(phone) {
      const op = "telephony.lineType";
      const c = creds(op);
      if (!E164_US.test(phone)) throw new TelephonyError("invalid_request", op);
      const hit = seen.get(phone);
      if (hit && hit.until > now()) return hit.type;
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
