/**
 * The one email normalization, fixed by the queen for sprint 2026-09-23-j:
 * trim, then lowercase, nothing cleverer. No Gmail dot folding, no plus-tag
 * stripping, no punycode handling. Every suppression read and every
 * suppression write goes through this function, and so does `send()`, so the
 * address a gate is asked about is byte-identical to the address the
 * unsubscribe endpoint wrote. INV-25: a suppressed address must be refused
 * under different casing or surrounding whitespace.
 *
 * Deliberately total and pure: it never throws and never validates. Shape
 * checks (an `@`, a nonempty local part) belong to the caller that needs
 * them, so this stays usable on the unsubscribe path, which accepts any
 * address a forwarded message could carry.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
