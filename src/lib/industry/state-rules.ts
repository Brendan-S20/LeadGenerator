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
  /** License kinds the rule names outright. */
  licenseKind: RegExp;
  /**
   * License kinds that clearly name a different license, which the rule does
   * not cover (issue #227). A license whose kind matches neither this nor
   * `licenseKind` (a generic "License", an empty kind, an unknown word) is held
   * to the rule: an unclear kind must not skip a legal requirement.
   */
  otherKinds: RegExp;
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
      // Licenses issued under other Michigan acts: the Electrical, Plumbing and
      // Mechanical (HVAC) Acts, boilers, fire alarm and suppression.
      otherKinds:
        /electric|plumb|mechanical|hvac|heating|cooling|refrigerat|air condition|boiler|fire alarm|fire suppression|sprinkler|journeyman|master (?:electrician|plumber)/i,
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
 * True when the rule holds this license (issue #227). A kind the rule names is
 * held; a kind that clearly names a different license is not; anything else,
 * a generic, empty or unknown kind, is held, so "License" cannot skip
 * R 338.1532(1).
 */
export function ruleCoversLicense(rule: StateLicenseRule, kind: string | null | undefined): boolean {
  const k = (kind ?? "").trim();
  if (rule.licenseKind.test(k)) return true;
  return !rule.otherKinds.test(k);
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
