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
 * One palette, no `prefers-color-scheme` variant. The pages this replaces
 * each carried their own ad hoc dark-mode flip; keeping that would mean a
 * second, unreviewed palette shipping in the same sprint. A product's own
 * brand surface is allowed to be one fixed thing, the way a printed logo is.
 */

export const PRODUCT_SURFACE_CSS = `
/* The tokens sit on :root, not on .np, for one reason: the document's own
   background has to be able to read --np-surface. A short page (the
   checkout, a canceled account) is shorter than the viewport, and with the
   surface colour scoped to .np the strip below it drew the browser's white,
   which put a visible seam across the bottom of a page about trust. */
:root{
  --np-ink:#122019;
  --np-surface:#FBFAF5;
  --np-surface-alt:#F1EEE4;
  --np-accent:#12684C;
  --np-accent-ink:#FFFFFF;
  --np-ink-muted:#55625B;
  --np-line:#DCE2D8;
  --np-inverse:#CFE0D6;
  --np-danger:#A3271F;
  --np-danger-ink:#FFFFFF;
  --np-radius-s:6px;
  --np-radius-m:10px;
  --np-radius-l:16px;
  --np-display:clamp(34px,24.36px + 2.472vw,56px);
  --np-h1:clamp(28px,22.74px + 1.348vw,40px);
  --np-h2:clamp(22px,19.37px + 0.674vw,28px);
  --np-h3:clamp(18px,17.12px + 0.225vw,20px);
  --np-lead:clamp(17px,16.12px + 0.225vw,19px);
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
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  color:var(--np-ink);
  background:var(--np-surface);
}
.np *{box-sizing:border-box}
.np a{color:inherit}
.np img{max-width:100%;display:block}

/* Type */
.np-eyebrow{margin:0;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--np-accent)}
.np-section.on-ink .np-eyebrow{color:var(--np-inverse)}
.np-display{margin:0;font-size:var(--np-display);line-height:1.08;letter-spacing:-.02em;font-weight:800}
.np-h1{margin:0;font-size:var(--np-h1);line-height:1.12;letter-spacing:-.015em;font-weight:800}
.np-h2{margin:0;font-size:var(--np-h2);line-height:1.18;letter-spacing:-.01em;font-weight:700}
.np-h3{margin:0;font-size:var(--np-h3);line-height:1.25;font-weight:700}
.np-lead{margin:0;font-size:var(--np-lead);line-height:1.55;color:var(--np-ink-muted)}
.np-body{margin:0;font-size:16px;line-height:1.6}
.np-small{margin:0;font-size:13px;line-height:1.5;color:var(--np-ink-muted)}
.np-muted{color:var(--np-ink-muted)}
.np-disclosure{margin:0;font-size:13px;line-height:1.55;color:var(--np-ink-muted)}
.np-section.on-ink .np-lead,.np-section.on-ink .np-small,.np-section.on-ink .np-disclosure,.np-section.on-ink .np-muted{color:var(--np-inverse)}

/* Layout */
.np-container{max-width:1120px;margin:0 auto;padding:0 20px}
.np-container-narrow{max-width:720px;margin:0 auto;padding:0 20px}
.np-section{padding:56px 0}
.np-section.tight{padding:32px 0}
.np-section.on-alt{background:var(--np-surface-alt)}
.np-section.on-ink{background:var(--np-ink);color:var(--np-surface)}

/* Buttons: a focus state and a pressed state on every one, per docs/05-design-system.md 6.7. */
.np-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;
  padding:12px 22px;border-radius:var(--np-radius-m);font-size:16px;font-weight:700;
  border:1.5px solid transparent;text-decoration:none;cursor:pointer;font-family:inherit;
  transition:transform .05s ease}
/* The ".np " prefix on the three colour rules is load bearing, not tidiness.
   ".np a" above is (0,1,1) and outranks a bare ".np-btn-primary" at (0,1,0),
   so every button that is an anchor rather than a <button> (the hero CTA,
   the landing page's "Choose {Tier}" links) inherited body ink and drew
   #122019 on #12684C: 2.3:1, an AA failure on the page's primary action.
   Scoping to the surface makes these (0,2,0), which wins on class count.
   Found by reading a screenshot, 2026-09-23. */
.np .np-btn-primary{background:var(--np-accent);color:var(--np-accent-ink);border-color:var(--np-accent)}
.np-btn-primary:active{transform:translateY(1px)}
.np .np-btn-ghost{background:transparent;color:var(--np-ink);border-color:var(--np-line)}
.np-btn-ghost:active{transform:translateY(1px)}
.np-section.on-ink .np-btn-ghost{color:var(--np-surface);border-color:rgba(251,250,245,.4)}
.np .np-btn-on-ink{background:var(--np-surface);color:var(--np-ink);border-color:var(--np-surface)}
.np-btn-on-ink:active{transform:translateY(1px)}
.np-btn:disabled{opacity:.55;cursor:not-allowed;transform:none}
.np-btn-block{width:100%}

.np :focus-visible{outline:3px solid var(--np-accent);outline-offset:3px;border-radius:4px}
.np-section.on-ink :focus-visible,.np-banner-test :focus-visible{outline-color:var(--np-surface)}

/* Card / badge */
.np-card{background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l);padding:20px}
.np-badge{display:inline-block;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;
  color:var(--np-accent-ink);background:var(--np-accent);border-radius:999px;padding:4px 10px}

/* Forms */
.np-field{display:block;margin-bottom:16px}
.np-field label{display:block;font-weight:700;font-size:14px;margin-bottom:6px}
.np-input{width:100%;font-size:16px;padding:12px 14px;border:1.5px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);color:var(--np-ink);font-family:inherit}
.np-help{font-size:13px;color:var(--np-ink-muted);margin-top:6px}
.np-error{color:var(--np-danger);font-weight:600;font-size:14px}

/* Grids */
.np-grid{display:grid;gap:20px}
.np-grid-4{grid-template-columns:repeat(4,1fr)}
.np-grid-3{grid-template-columns:repeat(3,1fr)}
@media (max-width:760px){.np-grid-4{grid-template-columns:1fr 1fr}}
@media (max-width:480px){.np-grid-4,.np-grid-3{grid-template-columns:1fr}}

/* Numbered steps */
.np-steps{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.np-step{display:flex;gap:16px;align-items:flex-start}
.np-step-num{flex:0 0 auto;width:36px;height:36px;border-radius:999px;background:var(--np-accent);
  color:var(--np-accent-ink);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px}

/* Q&A */
.np-qa{display:grid;gap:24px;margin:0}
.np-qa dt{font-weight:800;font-size:17px;margin:0 0 6px}
.np-qa dd{margin:0;color:var(--np-ink-muted);line-height:1.55}

/* Header / footer, shared by every control page */
.np-header{position:sticky;top:0;z-index:5;background:var(--np-surface);border-bottom:1px solid var(--np-line)}
.np-header-row{max-width:1120px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.np-wordmark{font-size:18px;font-weight:800;letter-spacing:-.01em;text-decoration:none;color:var(--np-ink)}
.np-signin{font-size:14px;font-weight:700;text-decoration:none;color:var(--np-ink);
  display:inline-flex;align-items:center;min-height:44px;padding:0 4px;border-radius:4px}
.np-footer{background:var(--np-ink);color:var(--np-inverse);padding:20px 0;text-align:center;font-size:13px}

/* TEST MODE banner: full width, unmissable, above the fold. Bounds: wording
   and placement are compliance-constrained (docs/copy-funnel-spec.md
   section 4); this file only carries how it looks. */
.np-banner-test{background:var(--np-danger);color:var(--np-danger-ink);text-align:center;
  font-weight:800;letter-spacing:.01em;padding:14px 16px;font-size:14px}
`;
