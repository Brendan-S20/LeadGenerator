/**
 * Issue #74, compliance ruling on the PR: the tenants whose texting program
 * (missed-call text-back from the site's number, #12) is on. Empty today:
 * nothing texts yet (INV-7). While a tenant is not here, its site says
 * nothing about texts or calls, serves no `/terms`, and its footer links
 * only `/privacy`, so no client site claims a service it does not have
 * (INV-9).
 *
 * A tenant is added here, in a reviewed commit, before its Twilio brand and
 * campaign are submitted, so the reviewer finds the texting pages live
 * (Twilio error 30932, CTIA 5.1.1 and 5.2.1).
 */
export const TEXTING_PROGRAM_TENANTS: ReadonlySet<string> = new Set<string>();

export function textingProgramOn(slug: string, tenants: ReadonlySet<string> = TEXTING_PROGRAM_TENANTS): boolean {
  return tenants.has(slug);
}
