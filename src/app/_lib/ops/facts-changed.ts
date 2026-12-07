import type { BusinessFacts } from "@/lib/schemas/site";
import { TOWN_PAGE_PURPOSE } from "@/lib/pipeline/town-pages";
import { townSlug } from "@/lib/seo/town-evidence";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { ServedSite } from "@/app/_lib/sites/store";
import type { AttentionGroup, AttentionRow } from "./dashboard";

/**
 * Issue #239 (#237 follow-up): a tenant whose stored facts changed after its
 * served version was built, most often because the owner saved their street
 * on /account (`saveOwnerAddress`). The served version records the digest of
 * the facts it was built from (`inputs.factsSha256`); when that no longer
 * matches `factsDigest` of the facts on record, the live site and its publish
 * block still show the old facts until an operator regenerates.
 *
 * A surface, not an actuator: it never regenerates (a regenerate sends the
 * owner a rebuilt notice, which is the operator's call). Derived from reads
 * that already exist, so it needs no store, column or migration, and the row
 * clears by itself once a regenerate serves a version built from the current
 * facts.
 *
 * Issue #494: a town entry saved or removed on /account is such a change, and
 * the row says which towns, a removed page first, because its review stays
 * live until the rebuild. A change to a review alone is not visible in the
 * stored pages, so it reads as the plain facts change.
 */

export interface FactsChangedTenant {
  readonly slug: string;
  readonly businessName: string | null;
}

export const FACTS_CHANGED_CLI = "regenerate the site from the business page so the live version uses the current facts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the live version's town pages and the saved town entries disagree on, in words, or "" when nothing shows. */
function townChange(inputs: NonNullable<ServedSite["inputs"]>, facts: BusinessFacts): string {
  const entries = new Map((facts.townEvidence ?? []).map((e) => [townSlug(e.town), e]));
  const live = new Map(
    (inputs.plan?.pages ?? [])
      .filter((p) => p.purpose.startsWith(TOWN_PAGE_PURPOSE))
      .map((p) => [townSlug(p.purpose.slice(TOWN_PAGE_PURPOSE.length)), { town: p.purpose.slice(TOWN_PAGE_PURPOSE.length), path: p.path }]),
  );
  const removed = [...live].filter(([slug]) => !entries.has(slug)).map(([, p]) => p.town);
  const unbuilt = [...entries]
    .filter(([slug, e]) => {
      const path = live.get(slug)?.path;
      const bodies = inputs.pages?.find((p) => p.path === path)?.sections.map((s) => ("body" in s ? s.body : undefined));
      return !bodies?.includes(e.job) || !bodies.includes(e.detail);
    })
    .map(([, e]) => e.town);
  return [
    removed.length > 0 ? `The owner removed a town entry and the live site still shows that page and its review: ${removed.join(", ")}.` : "",
    unbuilt.length > 0 ? `A saved town entry is not on the live site as written: ${unbuilt.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export async function factsChangedGroup(
  tenants: readonly FactsChangedTenant[],
  served: (slug: string) => Promise<Pick<ServedSite, "ref" | "generation" | "inputs"> | null>,
  factsFor: (slug: string) => Promise<BusinessFacts | null>,
): Promise<AttentionGroup> {
  const rows: AttentionRow[] = [];
  const unread: string[] = [];
  for (const t of tenants) {
    let site: Pick<ServedSite, "ref" | "generation" | "inputs"> | null;
    let facts: BusinessFacts | null;
    try {
      site = await served(t.slug);
      facts = site?.inputs ? await factsFor(t.slug) : null;
    } catch {
      unread.push(t.slug);
      continue;
    }
    if (!site?.inputs || !facts) continue;
    if (site.inputs.factsSha256 === factsDigest(facts)) continue;
    rows.push({
      slug: t.slug,
      primary: t.businessName ? `${t.businessName}, ${t.slug}` : t.slug,
      secondary: [
        townChange(site.inputs, facts),
        `Facts changed since the live version (${site.ref}) was built, for example an owner saved their street address or a town entry. The live site and its publish block still show the old facts until it is rebuilt.`,
      ]
        .filter(Boolean)
        .join(" "),
      at: site.generation.finishedAt || null,
      href: `/ops/prospects/${t.slug}`,
      hrefLabel: "Open business",
      cli: FACTS_CHANGED_CLI,
    });
  }
  const problem =
    unread.length === 0
      ? null
      : `The live version or facts of ${plural(unread.length, "tenant")} could not be read (${unread.join(", ")}), so a facts change there cannot be ruled out. Nothing listed does not mean none.`;
  return { modeled: true, rows, problem };
}
