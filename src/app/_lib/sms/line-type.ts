import type { E164 } from "@/lib/providers/telephony";

/**
 * Issue #68 / #12: what kind of line a caller's number is. A missed-call
 * text-back goes only to a `mobile` line. Everything else gets nothing:
 * a landline cannot receive a text, and `voip` and `unknown` are not known to.
 * A lookup that throws counts as `unknown` (fail closed).
 */
export type LineType = "mobile" | "landline" | "voip" | "unknown";

export interface LineTypeLookup {
  /** `tenant` is the business slug the daily lookup cap counts against. */
  lookup(phone: E164, tenant: string): Promise<LineType>;
}

/**
 * The default: nothing is asked, so every number is `unknown` and no text-back leaves.
 * The carrier lookup (`twilioLineType`) bills per call, so it stands in only when
 * SMS_LINE_LOOKUP_LIVE is true (`lineTypeLookup` in `./wiring.ts`).
 */
export const unwiredLineTypeLookup: LineTypeLookup = { lookup: async () => "unknown" };

/** The line type of `phone`, never throwing: a failing or odd answer is `unknown`. */
export async function lineTypeOf(phone: E164, lookup: LineTypeLookup | undefined, tenant: string): Promise<LineType> {
  try {
    const t = await (lookup ?? unwiredLineTypeLookup).lookup(phone, tenant);
    return t === "mobile" || t === "landline" || t === "voip" ? t : "unknown";
  } catch {
    return "unknown";
  }
}

/** A fixed lookup for tests: numbers listed get their type, every other number is `unknown`. */
export function fakeLineTypes(types: Readonly<Record<string, LineType>>): LineTypeLookup & { readonly asked: string[]; readonly tenants: string[] } {
  const asked: string[] = [];
  const tenants: string[] = [];
  return {
    asked,
    tenants,
    async lookup(phone, tenant) {
      asked.push(phone);
      tenants.push(tenant);
      return types[phone] ?? "unknown";
    },
  };
}
