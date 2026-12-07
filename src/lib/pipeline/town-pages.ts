import { SitePage, type BusinessFacts, type SitePlan, type TownEvidence } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import { pageCapsForTier } from "@/lib/billing/tier-caps";
import { townPagePath, townSlug, usableTownEvidence } from "@/lib/seo/town-evidence";
import { closeEveryPage } from "./dress";
import { runQaGate, type Finding } from "./qa";

/**
 * Issue #487: town pages, composed from the owner's own evidence. No model is
 * asked: the job and the local detail are printed word for word, and the
 * renderer draws the town's review. Towns are the first N of the confirmed
 * service area for the tier, in the owner's order; a town with no usable
 * evidence gets no page.
 */
export interface TownPages {
  readonly pages: SitePage[];
  readonly specs: SitePlan["pages"];
  /** Towns with an entry that could not become a page, and why. */
  readonly leftOut: ReadonlyArray<{ readonly town: string; readonly why: string; readonly finding?: Finding }>;
}

/** A town page's `purpose` in the stored plan is this and the town, which is how a served town page is told from any other. */
export const TOWN_PAGE_PURPOSE = "Town page for ";

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}\u2026`;
}

function townPage(facts: BusinessFacts, town: string, path: string, evidence: TownEvidence) {
  const name = facts.displayName;
  const description = `${name} serves ${town}. Read about a job there, what a customer said, and how to reach us.`;
  return SitePage.safeParse({
    path,
    title: clip(`${town} | ${name}`, 70),
    metaDescription: clip(description, 160),
    sections: [
      { kind: "hero", eyebrow: "Service area", heading: `${name} in ${town}`, body: `A job in ${town}, what a customer there said, and how to reach us.` },
      { kind: "about", eyebrow: "A job here", heading: `A job in ${town}`, body: evidence.job },
      { kind: "summary", eyebrow: "Local detail", heading: `Working in ${town}`, body: evidence.detail },
      { kind: "reviews", eyebrow: "Review", heading: `From a customer in ${town}` },
    ],
  });
}

/** The gate reads its first page as home when none is "/", so the page is judged beside a stand-in whose own findings are ignored. */
function homeStandIn(page: SitePage): SitePage {
  return { ...page, path: "/", sections: page.sections.slice(0, 1) };
}

export function composeTownPages(facts: BusinessFacts, tier: string | null | undefined, packId: PackId): TownPages {
  const pages: SitePage[] = [];
  const specs: SitePlan["pages"] = [];
  const leftOut: Array<TownPages["leftOut"][number]> = [];
  if (facts.sample === true) return { pages, specs, leftOut };
  const entries = new Set((facts.townEvidence ?? []).map((e) => townSlug(e.town)));
  for (const town of facts.serviceArea.slice(0, pageCapsForTier(tier).townPages)) {
    if (!entries.has(townSlug(town))) continue;
    const path = townPagePath(town);
    const evidence = usableTownEvidence(facts, town);
    if (!path || !evidence) {
      leftOut.push({ town, why: "The entry is too short, or repeats another town's words." });
      continue;
    }
    if (pages.some((p) => p.path === path)) continue;
    // Health care: a reviewer is named by first name and last initial only.
    if (packId === "medical_dental" && !/^\S+(?: \S\.)?$/.test(evidence.review.author.trim())) {
      leftOut.push({ town, why: "Name a patient by first name and last initial only." });
      continue;
    }
    const parsed = townPage(facts, town, path, evidence);
    if (!parsed.success) {
      leftOut.push({ town, why: "The town or business name is too long for a page heading." });
      continue;
    }
    const page = closeEveryPage([parsed.data], facts)[0]!;
    // The copy gate reads this page alone first, so one entry it refuses leaves
    // that town out instead of failing the whole site's build.
    const blocker = runQaGate([homeStandIn(page), page], facts, packId, undefined, "preview", undefined, 1, tier).findings.find((f) => f.severity === "blocker" && f.where.startsWith(path));
    if (blocker) {
      leftOut.push({ town, why: blocker.detail, finding: blocker });
      continue;
    }
    pages.push(page);
    specs.push({
      path,
      title: page.title,
      navLabel: clip(town, 20),
      purpose: `${TOWN_PAGE_PURPOSE}${town}`,
      sections: page.sections.map((s) => s.kind),
    });
  }
  return { pages, specs, leftOut };
}
