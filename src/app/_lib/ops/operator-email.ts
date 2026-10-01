import { normalizeEmail } from "@/lib/providers/outbound/normalize";

/**
 * Operator email, the sign-in key (ADR-0029 decision 1). Stored exactly as
 * the one `normalizeEmail` writes it (trim, then lower case, nothing
 * cleverer), which migration 0024's trigger enforces, so a lookup is an exact
 * match on the normalized value.
 *
 * Imported by the sign-in path. `normalizeEmail`'s module imports nothing, and
 * the INV-28 scan (clause f) admits it as the one provider entry the sign-in
 * path may reach beyond the db entry, with a test pinning that it stays
 * import-free.
 */

/** RFC 5321's limits: 64 for the local part, 254 for the whole path. */
const MAX_LOCAL = 64;
const MAX_ADDRESS = 254;

/**
 * The normalized operator email, or null when the input is not shaped like an
 * address: exactly one @, a nonempty local part, a domain with a dot and no
 * empty label, no whitespace, within RFC 5321's lengths. A shape check only;
 * nothing is sent to it in Deploy A.
 */
export function operatorEmail(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const email = normalizeEmail(raw);
  if (email.length > MAX_ADDRESS || /\s/.test(email)) return null;
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > MAX_LOCAL) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || labels.some((label) => label.length === 0)) return null;
  return email;
}

/** The part before the @, normalized; the whole input when there is no @. */
export function emailLocalPart(email: string): string {
  const normalized = normalizeEmail(email);
  const at = normalized.indexOf("@");
  return at < 0 ? normalized : normalized.slice(0, at);
}
