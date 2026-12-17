/**
 * The CustomerReady product surface: one hand built palette and type scale for
 * the control plane itself (the landing page, claim, checkout, account and
 * confirm), distinct from the tenant design system in `src/lib/design/`.
 *
 * This is not a tenant theme. A tenant theme is chosen by the model from an
 * enum and rendered onto a stranger's storefront with nobody reviewing it
 * before it goes live (ADR-0007). This is CustomerReady's own brand surface,
 * hand built once, reviewed here, and used nowhere else. The same rule that
 * protects a tenant's site applies in spirit: one accent, contrast checked,
 * no per-page color decision.
 *
 * Palette (documented in `docs/05-design-system.md` "10. The product
 * surface"):
 *   ink        #122019   surface     #FBFAF5   accent     #12684C
 *   surfaceAlt #F1EEE4   accentInk   #FFFFFF   inkMuted   #55625B
 *   line       #DCE2D8   inverse     #CFE0D6   danger     #A3271F
 *
 * Every text/background pair actually drawn below was checked against WCAG
 * AA (4.5:1) by hand before this shipped: body ink on surface 16.1:1, ink on
 * surfaceAlt 14.5:1, inkMuted on surface 6.1:1, inkMuted on surfaceAlt
 * 5.5:1, accentInk on accent 6.75:1, accent on surface 6.5:1, accent on
 * surfaceAlt 5.8:1, surface on ink 16.1:1, inverse on ink 12.3:1, white on
 * danger 7.3:1, danger on surface 7.0:1. `accent` on `ink` measures 2.5:1,
 * so, exactly as section 3's rule for tenant themes, nothing on an inverted
 * (`on-ink`) section is ever drawn in `accent`: marks go to `surface`,
 * secondary text to `inverse`, and a button on an inverted section is
 * `np-btn-on-ink` (page surface on ink), never the accent button.
 *
 * Sprint ll1 (docs/design/landing-system.md, approved by Brendan) turned this
 * file into the token sheet for every control page: solid derived colours in
 * place of rgba literals, eight type roles plus one app heading, one 1200
 * container, four radii, two shadows, and `--np-edge` on every control edge,
 * because `--np-line` on `surface` is 1.26:1 and WCAG 1.4.11 asks 3:1 of an
 * input's boundary. Derived pairs, computed: ink on accent-tint 13.88, muted
 * on accent-tint 5.27, accent on accent-tint 5.56, white on accent-strong
 * 8.55, surface on ink-raised 13.72, inverse on ink-raised 10.44, inverse on
 * ink-tile 9.08; edges: edge on surface 3.59, on surface-alt 3.23, on
 * accent-tint 3.09; ink-edge on ink 4.76, on ink-raised 4.05.
 *
 * One palette, no `prefers-color-scheme` variant. The pages this replaces
 * each carried their own ad hoc dark-mode flip; keeping that would mean a
 * second, unreviewed palette shipping in the same sprint. A product's own
 * brand surface is allowed to be one fixed thing, the way a printed logo is.
 */

export const PRODUCT_SURFACE_CSS = minify(`
/* The tokens sit on :root, not on .np, for one reason: the document's own
   background has to be able to read --np-surface. A short page (the
   checkout, a canceled account) is shorter than the viewport, and with the
   surface colour scoped to .np the strip below it drew the browser's white,
   which put a visible seam across the bottom of a page about trust. */
:root{
  --np-ink:#122019;
  --np-ink-raised:#202D26;
  --np-ink-tile:#293730;
  --np-ink-line:#38463F;
  --np-ink-edge:#7C8C83;
  --np-surface:#FBFAF5;
  --np-surface-frost:rgba(251,250,245,.94);
  --np-surface-alt:#F1EEE4;
  --np-line:#DCE2D8;
  --np-edge:#7A877F;
  --np-accent:#12684C;
  --np-accent-strong:#0E5740;
  --np-accent-tint:#E4EBE4;
  --np-accent-ink:#FFFFFF;
  --np-ink-muted:#55625B;
  --np-inverse:#CFE0D6;
  --np-signal:#C7D9CE;
  --np-danger:#A3271F;
  --np-danger-ink:#FFFFFF;
  --np-radius-s:8px;
  --np-radius-m:12px;
  --np-radius-l:20px;
  --np-radius-pill:999px;
  --np-shadow-raise:0 1px 2px rgba(18,32,25,.06),0 12px 28px -18px rgba(18,32,25,.35);
  --np-shadow-lift:0 2px 6px -2px rgba(18,32,25,.14),0 40px 72px -36px rgba(18,32,25,.55);
  --np-face-text:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  --np-display:${fluid(40, 64)};
  --np-title:${fluid(30, 44)};
  --np-figure:${fluid(32, 48)};
  --np-h1:var(--np-title);
  --np-h2:${fluid(22, 26)};
  --np-h3:${fluid(19, 21)};
  --np-lead:${fluid(18, 20)};
  --np-body:${fluid(16, 17)};
  --np-small:14px;
  --np-micro:12px;
  --np-band:${fluid(64, 112)};
  --np-band-s:${fluid(40, 64)};
  --np-head-gap:${fluid(32, 48)};
  --np-gap:${fluid(16, 24)};
  --np-wrap:1200px;
  --np-gutter:${fluid(20, 24)};
}
html{background:var(--np-surface)}
/* The root layout is not this file's to edit, and it leaves <body> with the
   user agent's 8px margin, which drew a pale frame around every full-bleed
   ink band. This stylesheet is injected by the control layout only, so
   zeroing it here touches the control plane and nothing else: a tenant site
   render never loads this string. */
body{margin:0}
.np{
  margin:0;
  min-height:100vh;
  font-family:var(--np-face-text);
  line-height:1.6;
  color:var(--np-ink);
  background:var(--np-surface);
}
.np *{box-sizing:border-box}
.np a{color:inherit}
.np img{max-width:100%;display:block}

/* Type: the roles of docs/design/landing-system.md 3.2. --np-h2 is the one
   role the landing does not use: a section heading inside a narrow app
   column (claim, account), where a 44px title would crowd the form. */
.np-eyebrow{margin:0;font-size:var(--np-micro);font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.np-section.on-ink .np-eyebrow{color:var(--np-inverse)}
.np-display{margin:0;font-size:var(--np-display);line-height:1.04;letter-spacing:-.02em;font-weight:800}
.np-h1{margin:0;font-size:var(--np-h1);line-height:1.1;letter-spacing:-.015em;font-weight:800}
.np-h2{margin:0;font-size:var(--np-h2);line-height:1.2;letter-spacing:-.01em;font-weight:700}
.np-h3{margin:0;font-size:var(--np-h3);line-height:1.3;letter-spacing:-.005em;font-weight:700}
.np-lead{margin:0;font-size:var(--np-lead);line-height:1.55;color:var(--np-ink-muted)}
.np-body{margin:0;font-size:var(--np-body);line-height:1.6}
.np-small{margin:0;font-size:var(--np-small);line-height:1.5;color:var(--np-ink-muted)}
.np-muted{color:var(--np-ink-muted)}
.np-disclosure{margin:0;font-size:var(--np-small);line-height:1.55;color:var(--np-ink-muted)}
.np-section.on-ink .np-lead,.np-section.on-ink .np-small,.np-section.on-ink .np-disclosure,.np-section.on-ink .np-muted{color:var(--np-inverse)}

/* Layout: one container on every control page, header and footer included. */
.np-container{max-width:var(--np-wrap);margin:0 auto;padding:0 var(--np-gutter)}
.np-container-narrow{max-width:720px;margin:0 auto;padding:0 var(--np-gutter)}
.np-section{padding:var(--np-band) 0}
.np-section.tight{padding:var(--np-band-s) 0}
.np-section.on-alt{background:var(--np-surface-alt)}
.np-section.on-ink{background:var(--np-ink);color:var(--np-surface)}

/* Buttons: one base, 48px tap target, a focus state and a pressed state on
   every one (docs/05 6.7). np-btn-ghost is the system's "secondary". */
.np-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:48px;
  padding:0 22px;border-radius:var(--np-radius-m);font-size:16px;font-weight:700;line-height:1.2;
  border:1.5px solid transparent;text-decoration:none;cursor:pointer;font-family:inherit;
  transition:transform .05s ease,background-color .15s ease}
.np-btn-l{min-height:56px;padding:0 28px;font-size:17px}
/* The ".np " prefix on the colour rules is load bearing, not tidiness.
   ".np a" above is (0,1,1) and outranks a bare ".np-btn-primary" at (0,1,0),
   so every button that is an anchor rather than a <button> (the hero CTA,
   the landing page's "Choose {Tier}" links) inherited body ink and drew
   #122019 on #12684C: 2.3:1, an AA failure on the page's primary action.
   Scoping to the surface makes these (0,2,0), which wins on class count.
   Found by reading a screenshot, 2026-09-23. */
.np .np-btn-primary{background:var(--np-accent);color:var(--np-accent-ink);border-color:var(--np-accent)}
.np .np-btn-primary:hover{background:var(--np-accent-strong);border-color:var(--np-accent-strong)}
.np .np-btn-ghost{background:transparent;color:var(--np-ink);border-color:var(--np-edge)}
.np .np-btn-ghost:hover{background:var(--np-accent-tint)}
.np .np-section.on-ink .np-btn-ghost{color:var(--np-surface);border-color:var(--np-ink-edge)}
.np .np-section.on-ink .np-btn-ghost:hover{background:var(--np-ink-raised)}
.np .np-btn-on-ink{background:var(--np-surface);color:var(--np-ink);border-color:var(--np-surface)}
.np .np-btn-on-ink:hover{background:var(--np-inverse);border-color:var(--np-inverse)}
.np-btn:active{transform:translateY(1px)}
.np-btn:disabled{opacity:.55;cursor:not-allowed;transform:none}
.np-btn-block{width:100%}

.np :focus-visible{outline:3px solid var(--np-accent);outline-offset:3px;border-radius:4px}
.np-section.on-ink :focus-visible,.np-banner-test :focus-visible{outline-color:var(--np-surface)}

/* Card / badge */
.np-card{background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l);padding:24px}
.np-badge{display:inline-block;font-size:var(--np-micro);font-weight:700;letter-spacing:.06em;text-transform:uppercase;
  color:var(--np-accent-ink);background:var(--np-accent);border-radius:var(--np-radius-pill);padding:4px 10px}
@media (max-width:640px){.np-card{padding:20px}}

/* Forms. The input's edge is --np-edge, 3.59:1 on surface: --np-line was
   1.26:1, which left the box's boundary below WCAG 1.4.11 on /claim and the
   account facts step (ll1 audit item 15). */
.np-field{display:block;margin-bottom:16px}
.np-field label{display:block;font-weight:700;font-size:14px;margin-bottom:6px}
.np-input{width:100%;min-height:48px;font-size:16px;padding:12px 14px;border:1.5px solid var(--np-edge);
  border-radius:var(--np-radius-s);background:var(--np-surface);color:var(--np-ink);font-family:inherit}
.np-help{font-size:var(--np-small);color:var(--np-ink-muted);margin-top:6px}
.np-error{color:var(--np-danger);font-weight:600;font-size:14px}

/* Grids */
.np-grid{display:grid;gap:var(--np-gap)}
.np-grid-4{grid-template-columns:repeat(4,1fr)}
.np-grid-3{grid-template-columns:repeat(3,1fr)}
@media (max-width:760px){.np-grid-4{grid-template-columns:1fr 1fr}}
@media (max-width:480px){.np-grid-4,.np-grid-3{grid-template-columns:1fr}}

/* Numbered steps */
.np-steps{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.np-step{display:flex;gap:16px;align-items:flex-start}
.np-step-num{flex:0 0 auto;width:36px;height:36px;border-radius:50%;background:var(--np-accent);
  color:var(--np-accent-ink);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px}

/* Q&A */
.np-qa{display:grid;gap:24px;margin:0}
.np-qa dt{font-weight:700;font-size:var(--np-h3);margin:0 0 6px}
.np-qa dd{margin:0;color:var(--np-ink-muted);line-height:1.55}

/* Header / footer, shared by every control page */
.np-header{position:sticky;top:0;z-index:5;background:var(--np-surface);border-bottom:1px solid var(--np-line)}
/* Printed, a sticky header lands wherever the page was scrolled to, over the
   text partway down. In print it stays at the top like any other block. */
@media print{.np-header{position:static}}
/* Browsers leave backgrounds off paper by default, so the footer, the ink bands
   and the green buttons printed pale grey text on white. In print each element
   keeps its own background with its text. .np itself, the page ground, is left
   to the browser, so the paper is not tinted edge to edge. */
@media print{.np *{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
.np-header-row{max-width:var(--np-wrap);margin:0 auto;padding:10px var(--np-gutter);min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.np-wordmark{font-size:18px;font-weight:800;letter-spacing:-.01em;text-decoration:none;color:var(--np-ink)}
.np-signin{font-size:15px;font-weight:700;text-decoration:none;color:var(--np-ink);
  display:inline-flex;align-items:center;min-height:44px;padding:0 4px;border-radius:var(--np-radius-s);white-space:nowrap}
.np-footer{background:var(--np-ink);color:var(--np-inverse);padding:20px 0;text-align:center;font-size:var(--np-small)}

/* TEST MODE banner: full width, unmissable, above the fold. Bounds: wording
   and placement are compliance-constrained (docs/copy-funnel-spec.md
   section 4); this file only carries how it looks. */
.np-banner-test{background:var(--np-danger);color:var(--np-danger-ink);text-align:center;
  font-weight:800;letter-spacing:.01em;padding:14px 16px;font-size:14px}
`);

/** tokens.fluid's formula (390 to 1280), local so this sheet reads nothing from the tenant system. */
export function fluid(min: number, max: number): string {
  const slope = ((max - min) / (1280 - 390)) * 100;
  const intercept = min - (slope * 390) / 100;
  return `clamp(${min}px, ${intercept.toFixed(2)}px + ${slope.toFixed(3)}vw, ${max}px)`;
}

/** Comments out, whitespace collapsed: the sheet is inline on every control page. */
function minify(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}
