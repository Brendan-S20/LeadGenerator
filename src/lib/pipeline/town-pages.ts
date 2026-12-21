import { SitePage, type BusinessFacts, type SitePlan, type TownEvidence } from "@/lib/schemas/site";
import type { PackId } from "@/lib/industry/packs";
import { pageCapsForTier } from "@/lib/billing/tier-caps";
import { shareCardTrade } from "@/lib/render/share-card";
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

/**
 * Issue #487, Dec 10 target map, ranks 1 to 10 and their "near me" sections.
 * One title per trade, never a new URL. `trade` is what the confirmed primary
 * service names (`shareCardTrade`), so a business whose trade is not named
 * keeps the plain town title. `firm` is the section noun ("roofing company").
 * Trades the site does not name today are left out on purpose.
 */
interface TradeWords {
  readonly primary: string;
  readonly nearMe: string;
  readonly firm: string;
  /** The emergency section exists only when the record states a response promise. */
  readonly emergency?: string;
}

const TRADE_WORDS: Readonly<Record<string, TradeWords>> = {
  Roofing: { primary: "Roofer", nearMe: "Roofer near me", firm: "roofing company" },
  Plumbing: { primary: "Plumber", nearMe: "Plumber near me", firm: "plumbing company", emergency: "Emergency plumber" },
  "Drain cleaning": { primary: "Drain cleaning", nearMe: "Drain cleaning near me", firm: "drain cleaning company" },
  "Heating and cooling": { primary: "Heating and cooling", nearMe: "HVAC near me", firm: "heating and cooling company", emergency: "Emergency HVAC" },
  Locksmith: { primary: "Locksmith", nearMe: "Locksmith near me", firm: "locksmith", emergency: "Emergency locksmith" },
  Siding: { primary: "Siding contractor", nearMe: "Siding contractors near me", firm: "siding company" },
  Windows: { primary: "Window replacement", nearMe: "Window replacement near me", firm: "window company" },
  Remodeling: { primary: "Home remodeling", nearMe: "Home remodeling near me", firm: "remodeling contractor" },
  "Auto repair": { primary: "Auto repair", nearMe: "Auto repair near me", firm: "auto repair shop" },
  "Marine service": { primary: "Boat repair", nearMe: "Boat repair near me", firm: "marine service" },
};

/** "a roofing company", "an auto repair shop". */
const withArticle = (noun: string): string => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

function tradeWords(facts: BusinessFacts, packId: PackId): TradeWords | null {
  const trade = shareCardTrade(facts, packId);
  return trade === null ? null : (TRADE_WORDS[trade] ?? null);
}

function townPage(facts: BusinessFacts, town: string, path: string, evidence: TownEvidence, words: TradeWords | null) {
  const name = facts.displayName;
  const description = words
    ? `${name} is ${withArticle(words.firm)} serving ${town}. Read about a job there, what a customer said, and how to reach us.`
    : `${name} serves ${town}. Read about a job there, what a customer said, and how to reach us.`;
  /* INV-9: an emergency line only where the owner's own response promise says emergency. The QA gate refuses it otherwise. */
  const promise = /\bemergenc/i.test(facts.responsePromise ?? "") ? facts.responsePromise?.trim() : undefined;
  return SitePage.safeParse({
    path,
    title: clip(words ? `${words.primary} in ${town} | ${name}` : `${town} | ${name}`, 70),
    metaDescription: clip(description, 160),
    sections: [
      { kind: "hero", eyebrow: "Service area", heading: words ? `${words.primary} in ${town}` : `${name} in ${town}`, body: `A job in ${town}, what a customer there said, and how to reach us.` },
      ...(words ? [{ kind: "summary", eyebrow: "Near you", heading: `${words.nearMe}? ${name} serves ${town}.`, body: `${name} is ${withArticle(words.firm)} in ${town}. Call us to set up a visit.` }] : []),
      ...(words?.emergency && promise ? [{ kind: "summary", eyebrow: "Urgent work", heading: `${words.emergency} in ${town}`, body: promise }] : []),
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
    const parsed = townPage(facts, town, path, evidence, tradeWords(facts, packId));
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
