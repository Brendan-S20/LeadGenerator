import type { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";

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
