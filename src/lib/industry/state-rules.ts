import type { PackId } from "@/lib/industry/packs";
import { stateName, type UsStateCode } from "@/lib/geo/us-states";

/**
 * Per-state license display rules, keyed by state code (ADR-0033).
 *
 * A rule says: in this state, for this pack, a site must show these license
 * details. The /start form makes the license number required only when the
 * owner's state has a rule for their trade's pack, and the QA gate blocks
 * when such a state's license details are missing. When the state is missing
 * or unreadable and some state has a rule for the pack, the gate blocks until
 * the state is added. In a known state with no rule the license is optional
 * and the gate warns instead of blocking.
 *
 * Today only Michigan has an entry. A new state's consumer protection and
 * home improvement rules get reviewed by Brendan before the first site there,
 * and any rule that comes out of that review lands here with its citation.
 */

export type LicenseDetail = "licensedName" | "licenseNumber" | "streetAddress";

export interface StateLicenseRule {
  /** Short id for QA rule names, "mi-builder" gives "INV-11 mi-builder-license". */
  id: string;
  pack: PackId;
  citation: string;
  requires: readonly LicenseDetail[];
  /** Which license kinds the rule covers. A license of another kind is not held to it. */
  licenseKind: RegExp;
}

export const STATE_LICENSE_RULES: Partial<Record<UsStateCode, readonly StateLicenseRule[]>> = {
  // Michigan residential builders and maintenance and alteration contractors
  // show the licensed name, the license number and a street address in
  // advertising. Mich. Admin. Code R 338.1532(1).
  MI: [
    {
      id: "mi-builder",
      pack: "trades_replacement",
      citation: "R 338.1532(1)",
      requires: ["licensedName", "licenseNumber", "streetAddress"],
      licenseKind: /builder|maintenance|alteration/i,
    },
  ],
};

/** The rule for this state and pack, or null when the state has none. */
export function licenseRuleFor(state: string | null | undefined, pack: PackId): StateLicenseRule | null {
  if (!state) return null;
  const rules = STATE_LICENSE_RULES[state as UsStateCode];
  return rules?.find((r) => r.pack === pack) ?? null;
}

/**
 * True when some state has a rule for this pack. A site in a known state
 * without the rule gets a check reminder, and a site with no readable state
 * is blocked until the state is added.
 */
export function packHasStateLicenseRule(pack: PackId): boolean {
  return Object.values(STATE_LICENSE_RULES).some((rules) => rules?.some((r) => r.pack === pack));
}

/** "Michigan" for "MI". The code itself when the name is unknown. */
export function ruleStateName(state: string): string {
  return stateName(state) ?? state;
}
