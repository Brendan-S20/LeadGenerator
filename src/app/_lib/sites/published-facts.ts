import type { BusinessOnRecord } from "@/app/_lib/leads/copy";
import type { BusinessFacts } from "@/lib/schemas/site";
import { factsDigest } from "./inputs";
import { withCurrentRouting } from "./served-facts";
import { loadProspect, readServedSite } from "./store";

/**
 * Issue #520: the facts the served version was built and published with
 * (`builtFacts`, checked against its digest), or null for a version built
 * before #520 or none at all. While the owner's newer facts wait for their
 * confirmation, these are the facts every visitor sees.
 */
export async function servedVersionFacts(slug: string): Promise<BusinessFacts | null> {
  const inputs = (await readServedSite(slug))?.inputs;
  return inputs?.builtFacts && factsDigest(inputs.builtFacts) === inputs.factsSha256 ? inputs.builtFacts : null;
}

/**
 * The business name and phone a visitor is shown, for pages outside the
 * published site's own route (the quote form's notice and result pages, and
 * the consent version they record): the served version's, never facts the
 * owner saved and has not confirmed. Lead delivery keeps the current record.
 */
export async function visitorBusiness(slug: string): Promise<BusinessOnRecord | null> {
  const record = await loadProspect(slug);
  if (!record) return null;
  const built = await servedVersionFacts(slug);
  const facts = built ? withCurrentRouting(built, record.facts) : record.facts;
  return { name: facts.displayName, phone: facts.phone ?? null };
}
