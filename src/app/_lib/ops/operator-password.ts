import { COMMON_PASSWORDS_TEXT } from "./common-passwords.data";
import { emailLocalPart } from "./operator-email";
import { normalizePassphrase } from "./gate";

/**
 * The operator password rules, ADR-0029 decision 2, from NIST SP 800-63B-4
 * (final), which INV-28 already adopts as its bar.
 *
 *   - Length: at least 15 characters, the single-factor floor, and at most 128.
 *     Counted as Unicode code points after the same trim and NFC the scrypt
 *     hash applies (`gate.normalizePassphrase`), so what is counted is what is
 *     hashed.
 *   - Any characters. No composition rules and no expiry.
 *   - Refused: an entry on the bundled common-password list (a repo file,
 *     `common-passwords.data.ts`, no network call), and anything containing
 *     the email's local part or "customerready", in any case.
 *
 * Applied where a password is SET: the ops-account CLI (create, set-email,
 * rotate) and the password change at /ops/account. Never at sign-in, which
 * only verifies.
 *
 * One judgment call, recorded here: a local part under three characters is not
 * treated as a word, so "b@example.com" does not refuse every password with a
 * "b" in it. NIST names the username as context-specific; a one or two letter
 * fragment is not a guess anyone would make from it.
 */

export const OPERATOR_PASSWORD_MIN_LENGTH = 15;
export const OPERATOR_PASSWORD_MAX_LENGTH = 128;

/** The product name, refused inside a password in any case (decision 2). */
const PRODUCT_WORD = "customerready";

/** Local parts shorter than this are not matched (see the note above). */
const LOCAL_PART_MIN_MATCH = 3;

export type PasswordRefusal = "too_short" | "too_long" | "common" | "contains_email" | "contains_product";

/** Operator-facing words for each refusal, shared by the CLI and /ops/account. */
export const PASSWORD_REFUSAL_TEXT: Readonly<Record<PasswordRefusal, string>> = {
  too_short: `The password must be at least ${OPERATOR_PASSWORD_MIN_LENGTH} characters. A short sentence works.`,
  too_long: `The password must be at most ${OPERATOR_PASSWORD_MAX_LENGTH} characters.`,
  common: "That password is on the common-password list. Choose another.",
  contains_email: "The password must not contain the part of your email before the @.",
  contains_product: "The password must not contain the word customerready.",
};

let commonSet: ReadonlySet<string> | null = null;

function commonPasswords(): ReadonlySet<string> {
  commonSet ??= new Set(COMMON_PASSWORDS_TEXT.split("\n"));
  return commonSet;
}

/** How many entries the bundled list holds. For tests and the CLI's help. */
export const COMMON_PASSWORD_COUNT = COMMON_PASSWORDS_TEXT.split("\n").length;

/** True when the password, normalized and lower cased, is on the bundled list. */
export function isCommonPassword(password: string): boolean {
  return commonPasswords().has(normalizePassphrase(password).toLowerCase());
}

/**
 * Why a new password is refused, or null when it may be set. `email` is the
 * operator's address (any casing; it is folded here), or null when the
 * operator has none, which skips only the local-part rule.
 */
export function passwordRefusal(password: string, opts: { email: string | null | undefined }): PasswordRefusal | null {
  const normalized = normalizePassphrase(password);
  const length = [...normalized].length;
  if (length < OPERATOR_PASSWORD_MIN_LENGTH) return "too_short";
  if (length > OPERATOR_PASSWORD_MAX_LENGTH) return "too_long";
  const folded = normalized.toLowerCase();
  if (commonPasswords().has(folded)) return "common";
  const local = opts.email ? emailLocalPart(opts.email) : "";
  if (local.length >= LOCAL_PART_MIN_MATCH && folded.includes(local)) return "contains_email";
  if (folded.includes(PRODUCT_WORD)) return "contains_product";
  return null;
}
