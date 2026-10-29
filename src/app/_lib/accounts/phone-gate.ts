import { phoneDigits } from "@/app/_lib/intake/schema";
import { loadProspect } from "@/app/_lib/sites/store";

/**
 * Issue #54 (Brendan, 2026-10-18): launch is call-only, with no quote form,
 * so the phone number on a site is the only way a customer reaches the owner.
 * A paid site without one cannot work. Claim, checkout and publish each
 * refuse a tenant whose confirmed facts have no valid US phone, through this
 * one test, and the ops dashboard lists every such tenant (`noPhoneGroup`).
 *
 * "Valid" is `phoneDigits` from the /start form's own schema: ten digits, or
 * eleven starting with 1.
 */

/** The ten digits of the facts' phone, or null when there is none a customer could call. */
export function callablePhone(facts: { readonly phone?: string | null } | null | undefined): string | null {
  const raw = facts?.phone;
  return typeof raw === "string" ? phoneDigits(raw) : null;
}

/** Whether the tenant's confirmed facts carry a phone a customer could call. A missing record reads as no phone. */
export async function tenantHasPhone(slug: string, load: (slug: string) => Promise<{ readonly facts: { readonly phone?: string | null } } | null> = loadProspect): Promise<boolean> {
  return callablePhone((await load(slug))?.facts) !== null;
}

export { NO_PHONE_CLAIM_LINE, NO_PHONE_LINE } from "./phone-copy";
