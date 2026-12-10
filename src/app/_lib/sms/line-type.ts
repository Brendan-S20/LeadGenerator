import type { E164 } from "@/lib/providers/telephony";

/**
 * Issue #68 / #12: what kind of line a caller's number is. A missed-call
 * text-back goes only to a `mobile` line. Everything else gets nothing:
 * a landline cannot receive a text, and `voip` and `unknown` are not known to.
 * A lookup that throws counts as `unknown` (fail closed).
 */
export type LineType = "mobile" | "landline" | "voip" | "unknown";

export interface LineTypeLookup {
  lookup(phone: E164): Promise<LineType>;
}

/**
 * The default: no lookup is wired, so every number is `unknown` and no text-back leaves.
 * TODO(#68): a real carrier lookup (Twilio Lookup line-type) bills per call. It is NOT
 * built here; it needs Brendan's approval of the cost and its own flag before it replaces this.
 */
export const unwiredLineTypeLookup: LineTypeLookup = { lookup: async () => "unknown" };

/** The line type of `phone`, never throwing: a failing or odd answer is `unknown`. */
export async function lineTypeOf(phone: E164, lookup: LineTypeLookup | undefined): Promise<LineType> {
  try {
    const t = await (lookup ?? unwiredLineTypeLookup).lookup(phone);
    return t === "mobile" || t === "landline" || t === "voip" ? t : "unknown";
  } catch {
    return "unknown";
  }
}

/** A fixed lookup for tests: numbers listed get their type, every other number is `unknown`. */
export function fakeLineTypes(types: Readonly<Record<string, LineType>>): LineTypeLookup & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async lookup(phone) {
      asked.push(phone);
      return types[phone] ?? "unknown";
    },
  };
}
