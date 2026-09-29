/**
 * Landing page lines that compliance approved as re-cuts, one constant each so
 * the page renders them and `../page.test.ts` pins them against the ruling
 * text in docs/03 from the same source. Both come from growth's option A,
 * approved verbatim (docs/03-compliance.md, INV-28, "Status 2026-09-27, the
 * sprint gg copy and wave A reviewed before push", "Growth's two re-cuts
 * (copy-funnel-spec 8.2 and 8.3), approved verbatim, option A each"). They
 * ship together, in one change, because until both land the page says the
 * domain is registered to the buyer and also says the domain is Coming.
 */

/**
 * docs/copy-funnel-spec.md section 8.2: the hero panel's title, and its
 * aria-label, the same words. The retired title and aria-label claimed
 * present ownership from the first day over a Domain row that is now
 * conditional (the spec keeps their text as the record).
 *
 * Coupling, as growth wrote it and the ruling binds: the title rests on four
 * facts (a domain we register goes in his name, and one he brings we never
 * hold; we never own the site or the writing; the photo consent takes a
 * permission, not a title; INV-5 limits us to manager access on a profile).
 * If the consent wording ever takes more than a permission, or INV-5 ever lets
 * us take ownership of a profile, or any domain is ever registered to The
 * North, this title is withdrawn in the same commit.
 */
export const OWN_PANEL_TITLE = "What we never own";

/**
 * docs/copy-funnel-spec.md section 8.3: the proof strip's first cell. The
 * retired cell stated as present a domain registered to the buyer, while the
 * page's own ladder labels the domain Coming (PS6).
 *
 * Coupling: the caption's first sentence is `EXPORT_SITE_NO_DOMAIN`'s
 * ownership clause and its second rests on INV-5. If either changes, this
 * cell is withdrawn in the same commit. When a buyer's purchase includes the
 * domain flow (`PURCHASE_INCLUDES_DOMAIN_FLOW` in `src/lib/render/html.ts`),
 * the cell may take a domain claim back, re-cut by growth and reviewed by
 * compliance in that commit.
 */
export const PROOF_OWNERSHIP_CELL = {
  figure: "Yours, not ours",
  caption: "The site and the writing are yours. We never ask to own your Google profile.",
} as const;

/**
 * docs/copy-funnel-spec.md section 8.6, the rankings answer's middle, growth's
 * proposal A approved verbatim (docs/03, INV-28, "The landing FAQ rankings
 * answer ... ruled 2026-09-27"). It replaces a sentence that described
 * carrying a buyer's old page addresses over and redirecting them: a move onto
 * his own domain, which the ladder labels Coming (PS6), done by code that does
 * not exist (PS1). Each clause is true today: purchase publishes nothing, no
 * feature writes to a customer's current site (DISCOVER only reads, INV-23),
 * and the private link is the ladder line's claim.
 *
 * Coupling: this comes off in the commit that makes a paid site public, with
 * the ladder line. The retired sentence returns then only if carrying old
 * addresses and writing redirects are built, reviewed by compliance.
 */
export const RANKINGS_NOTHING_MOVES =
  "Today, signing up moves nothing. We don't change anything on your current site, and the site we build for you stays at a private link.";

/**
 * The interest form's interim pair, approved verbatim by the compliance office
 * (docs/03-compliance.md, INV-25, "Ruling 2026-09-29 (sprint kk), the preview
 * link a visitor asks for on our own form (F1)", "The form's words, ruled").
 * They replaced the 8.7 body and register lines (spec 12.11 keeps their
 * text), which promised a build and a send that have no path:
 * `/api/interest` records a row and sends nothing.
 *
 * Coupling: neither line says "link", because under R5 the one message may
 * carry none. "Once" binds R2 from today. The live pair replaces these only
 * when R1 to R8 hold, drafted by growth and reviewed with the template.
 */
export const INTEREST_BEFORE_SUBMIT =
  "Leave your business and your email. We're not building sites from this form yet. When we are, we'll email you once.";

export const INTEREST_AFTER_SUBMIT =
  "Thanks, we saved your request. Nothing is on its way yet. When we can build your site, we'll email you once.";
