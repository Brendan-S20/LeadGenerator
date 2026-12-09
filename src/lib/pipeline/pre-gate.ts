import type { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import { sectionText } from "./qa";

/**
 * Deterministic fixes applied to the written pages before the QA gate sees
 * them (CR #66 v6). Each one only removes a way the model's output can point
 * at something that does not exist. None of them adds a fact, a page or a
 * claim, and the gate's own checks are unchanged: it judges exactly what these
 * return.
 */

/** The top-level record key a citation names: `licenses[0].number` and `business_facts.licenses` both name `licenses`. */
export function citedKey(sourceField: string): string {
  const bare = sourceField.trim().replace(/^business_facts\./, "");
  return /^[A-Za-z_][A-Za-z0-9_]*/.exec(bare)?.[0] ?? bare;
}

/** True when a licence on record carries a number someone could look up. */
export function hasLicenceNumber(facts: BusinessFacts): boolean {
  return facts.licenses.some((l) => (l.number ?? "").trim() !== "");
}

export interface LicenceLineDrop {
  readonly path: string;
  readonly text: string;
}

/**
 * A licence line with no number on record is a placeholder, so it is dropped
 * before QA: every claim and trust signal citing `licenses` comes off when no
 * licence carries a number. With a number on record nothing is touched: the
 * gate judges the line against the record. The renderer already draws only a
 * licence with a number (html.ts), so no placeholder can reach a page either way.
 */
export function dropEmptyLicenceLines(pages: readonly SitePage[], facts: BusinessFacts): { pages: SitePage[]; dropped: LicenceLineDrop[] } {
  if (hasLicenceNumber(facts)) return { pages: [...pages], dropped: [] };
  const dropped: LicenceLineDrop[] = [];
  const out = pages.map((page) => ({
    ...page,
    sections: page.sections.map((section) => {
      const claims = section.claims.filter((c) => {
        if (citedKey(c.sourceField) !== "licenses") return true;
        dropped.push({ path: page.path, text: c.text });
        return false;
      });
      const signals = section.signals.filter((s) => {
        if (citedKey(s.sourceField) !== "licenses") return true;
        dropped.push({ path: page.path, text: `${s.value} ${s.label}` });
        return false;
      });
      return claims.length === section.claims.length && signals.length === section.signals.length ? section : { ...section, claims, signals };
    }),
  }));
  return { pages: out, dropped };
}

/**
 * The plan always gives the home page a place for "Get My Estimate" to land:
 * a home page with neither a contact nor a cta section gains a cta section,
 * the standard close. A section, never a page: no page the facts cannot back
 * is added.
 */
export function ensureHomeContactAnchor(plan: SitePlan): SitePlan {
  const pages = plan.pages.map((page) => {
    if (page.path !== "/" || page.sections.includes("contact") || page.sections.includes("cta")) return page;
    return { ...page, sections: [...page.sections, "cta" as const] };
  });
  return { ...plan, pages };
}

/**
 * Where an internal link with no page behind it is sent: the planned contact
 * page when there is one, else the home page's contact or cta section (each
 * section renders with its kind as its id), else the home page itself.
 */
export function contactTarget(pages: readonly SitePage[]): string {
  if (pages.some((p) => p.path === "/contact")) return "/contact";
  const home = pages.find((p) => p.path === "/");
  if (home?.sections.some((s) => s.kind === "contact")) return "/#contact";
  if (home?.sections.some((s) => s.kind === "cta")) return "/#cta";
  return "/";
}

export interface LinkRewrite {
  readonly path: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Every internal action href whose page is not on the site is pointed at the
 * contact target. The action and its label stay: a CTA is never dropped, it
 * is only made to land somewhere real. External, anchor-only and mailto/tel
 * links are untouched, and the gate's internal-404 check still runs after.
 */
export function rewriteUnplannedLinks(pages: readonly SitePage[]): { pages: SitePage[]; rewritten: LinkRewrite[] } {
  const known = new Set(pages.map((p) => p.path));
  const target = contactTarget(pages);
  const rewritten: LinkRewrite[] = [];
  const out = pages.map((page) => ({
    ...page,
    sections: page.sections.map((section) => {
      let changed = false;
      const actions = section.actions.map((action) => {
        if (!action.href.startsWith("/")) return action;
        const path = action.href.split("#")[0] ?? "";
        if (path === "" || known.has(path)) return action;
        changed = true;
        rewritten.push({ path: page.path, label: action.label, from: action.href, to: target });
        return { ...action, href: target };
      });
      return changed ? { ...section, actions } : section;
    }),
  }));
  return { pages: out, rewritten };
}

const BODY_MAX = 1200;
const BULLETS_MAX = 14;

/** Adds one sentence to a section: to its body when it fits, else as a bullet. Null when neither fits. */
function withSentence(section: SitePage["sections"][number], sentence: string): SitePage["sections"][number] | null {
  const body = section.body?.trim() ?? "";
  const joined = body === "" ? sentence : `${body} ${sentence}`;
  if (joined.length <= BODY_MAX) return { ...section, body: joined };
  if (section.bullets.length < BULLETS_MAX && sentence.length <= 200) return { ...section, bullets: [...section.bullets, sentence] };
  return null;
}

/** As a sentence: trimmed, with a closing full stop when it has none. */
function asSentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

export interface FinancingCarry {
  readonly path: string;
}

/** A clause that is nothing but a maximum repayment period ("up to 84 months"); "for 12 months" may bound a rate, so it is never dropped. */
const PERIOD_ONLY = /^up to\s+\d+\s+(?:months?|years?)(?:\s+to pay)?$/i;
/** Promotional or conditional terms: a cut could change what the offer means, so these are never cut. */
export const CONDITIONAL = /(?<![\d.])0(?:\.0+)?\s?%|\bintro|\bpromo|\bthen\b|\botherwise\b|\bif paid\b|\bdeferred\b|\bno interest\b|\binterest[- ]free\b|\bsame[- ]as[- ]cash\b/i;

/**
 * The record's financing text as the gate's own offer check (INV-9/INV-13,
 * 12 CFR 1026.24) accepts it in a financing section. The whole sentence when
 * it passes. Otherwise, only when the terms are not promotional or
 * conditional, the sentence without the clauses that are nothing but a
 * repayment period (a trigger term with no payment schedule on record); every
 * other clause stays, and commas inside numbers are never split. Null when
 * that still fails, so the gate blocks the empty section as before.
 */
export function gateSafeTerms(facts: BusinessFacts): string | null {
  const terms = facts.financing?.trim() ?? "";
  if (!/\d/.test(terms)) return null;
  const ok = (text: string) => unsupportedOffers(text, facts as FactsForOffers, undefined, { financingSection: true }).length === 0;
  const sentence = asSentence(terms);
  if (ok(sentence)) return sentence;
  if (CONDITIONAL.test(terms)) return null;
  // More than one rate may be an introductory rate and the rate after it: never cut those.
  if ((terms.match(/%/g) ?? []).length > 1) return null;
  const clauses = terms.replace(/[.!?]+$/, "").split(/,(?!\d{3})/).map((c) => c.trim()).filter(Boolean);
  const kept = clauses.filter((c) => !PERIOD_ONLY.test(c));
  if (kept.length === clauses.length || kept.length === 0) return null;
  const joined = asSentence(kept.join(", "));
  return /\d/.test(joined) && ok(joined) ? joined : null;
}

/**
 * A financing section with no figure in it, when the record holds financing
 * terms with a figure: the terms from `gateSafeTerms` are added to the section
 * (#520 v3 run, `pricing empty-financing-section`). Copied from the record,
 * never written, so it adds no fact. Otherwise nothing is touched and the gate
 * still blocks the empty section.
 */
export function carryFinancingTerms(pages: readonly SitePage[], facts: BusinessFacts): { pages: SitePage[]; carried: FinancingCarry[] } {
  const terms = gateSafeTerms(facts);
  if (!terms) return { pages: [...pages], carried: [] };
  const carried: FinancingCarry[] = [];
  const out = pages.map((page) => {
    let changed = false;
    const sections = page.sections.map((section) => {
      if (section.kind !== "financing" || /\d/.test(sectionText(section))) return section;
      const next = withSentence(section, terms);
      if (!next) return section;
      changed = true;
      carried.push({ path: page.path });
      return next;
    });
    return changed ? { ...page, sections } : page;
  });
  return { pages: out, carried };
}

/** Sections a sentence about the method may join, best first. Never reviews (a placement marker) or warranty (rendered from the record). */
const METHOD_TARGETS = ["process", "services", "summary", "about", "cta", "hero", "contact", "faq"] as const;

export interface MethodCarry {
  readonly path: string;
  readonly kind: string;
}

/**
 * The named process on record (`methodology`) on every page in `paths` that
 * does not already name it (#520 v3 run, `methodology not-propagated`). One
 * sentence built from the record only: the name and its promise, or its step
 * titles when there is no promise. The gate's check is unchanged and still
 * judges the result.
 */
export function carryMethodName(
  pages: readonly SitePage[],
  facts: BusinessFacts,
  paths: ReadonlySet<string>,
): { pages: SitePage[]; carried: MethodCarry[] } {
  const method = facts.methodology;
  if (!method) return { pages: [...pages], carried: [] };
  const needle = method.name.replace(/^(the|our)\s+/i, "").toLowerCase();
  const detail = method.promise?.trim() || method.steps.map((s) => s.title.trim()).filter(Boolean).join(", ");
  const sentence = asSentence(detail ? `${method.name}: ${detail}` : method.name);
  const carried: MethodCarry[] = [];
  const out = pages.map((page) => {
    if (!paths.has(page.path)) return page;
    if (page.sections.some((s) => sectionText(s).toLowerCase().includes(needle))) return page;
    for (const kind of METHOD_TARGETS) {
      const at = page.sections.findIndex((s) => s.kind === kind);
      if (at === -1) continue;
      const next = withSentence(page.sections[at]!, sentence);
      if (!next) continue;
      carried.push({ path: page.path, kind });
      return { ...page, sections: page.sections.map((s, i) => (i === at ? next : s)) };
    }
    return page;
  });
  return { pages: out, carried };
}
