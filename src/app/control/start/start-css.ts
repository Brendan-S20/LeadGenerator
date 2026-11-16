import { minifyCss } from "@/app/control/_components/site-chrome";

/**
 * /start's own rules over the product surface (`product-surface.ts`): every
 * colour, radius and size is a token from docs/design/landing-system.md.
 * One column on a phone, two from 1024px. Inputs are the system's 48px
 * `.np-input`; checkboxes and radios sit in rows at least 44px tall; the
 * focus ring is the surface's `:focus-visible`.
 */
export const START_CSS = minifyCss(`
.st{padding:var(--np-band-s) 0 var(--np-band)}
.st-body{max-width:880px;margin:0 auto}
.st-intro{margin:0 0 24px}
.st-title{margin:8px 0 12px;font-size:var(--np-title);line-height:1.08;font-weight:800;letter-spacing:-.02em}
.st-lead{max-width:60ch;margin:0 0 12px}

/* Sections: one raised panel per group, the legend inside it. */
.st-group{min-width:0;margin:0 0 20px;padding:20px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);
  background:var(--np-surface);box-shadow:var(--np-shadow-raise)}
.st-group>legend{float:left;width:100%;padding:0;margin:0 0 16px;font-size:var(--np-h3);font-weight:800;line-height:1.25}
.st-grid{clear:both;display:grid;grid-template-columns:minmax(0,1fr);gap:0 24px}
.st-field{min-width:0}
.st-help{margin:-2px 0 8px}
.st-area{min-height:120px;resize:vertical;line-height:1.5}
.st-error{margin:6px 0 0}
.st-has-error .np-input{border-color:var(--np-danger);border-width:2px}

/* Checkboxes: the box and its words are one tap target. */
.st-check{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;align-items:start;min-height:44px;padding:10px 0;margin:0 0 8px}
.st-check input{width:24px;height:24px;margin:2px 0 0;accent-color:var(--np-accent);cursor:pointer}
.st-check label{font-weight:600;font-size:16px;line-height:1.45;cursor:pointer}
.st-check label a{font-weight:700;text-decoration:underline;text-underline-offset:3px}
.st-check .st-error{grid-column:2}

/* Yes or no, as two large choices. */
.st-radios{min-width:0;margin:0 0 16px;padding:0;border:0}
.st-radios>legend{padding:0;margin:0 0 6px;font-weight:700;font-size:14px}
.st-radio-row{display:flex;flex-wrap:wrap;gap:12px}
.st-radio{display:inline-flex;align-items:center;gap:10px;min-height:48px;min-width:104px;padding:0 16px;
  border:1.5px solid var(--np-edge);border-radius:var(--np-radius-s);background:var(--np-surface);font-weight:700;cursor:pointer}
.st-radio input{width:20px;height:20px;margin:0;accent-color:var(--np-accent);cursor:pointer}
.st-radio:has(input:checked){border-color:var(--np-accent);background:var(--np-accent-tint)}
.st-has-error .st-radio{border-color:var(--np-danger)}

/* Issue #240: the Other business description shows only while Other is picked. Without :has it always shows, and its help says when it is required. */
.st-grid:has(#st-trade option[value="other"]:not(:checked)) .st-field:has(>#st-tradeDescription){display:none}

/* The honeypot: off screen, never display:none (some fillers skip hidden fields). */
.st-hp{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}

.st-summary{margin:0 0 20px;padding:16px 20px;border:2px solid var(--np-danger);border-radius:var(--np-radius-m);background:var(--np-surface)}
.st-summary-head{margin:0 0 8px;font-weight:800;color:var(--np-danger)}
.st-summary ul{margin:0;padding-left:20px}
.st-summary li{padding:4px 0}
.st-summary a{color:var(--np-danger);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.st-banner{font-weight:700;color:var(--np-danger)}

.st-send{padding:4px 0 0}
.st-submit{width:100%}
.st-fine{margin:12px 0 0;color:var(--np-ink-muted)}

.st-steps{margin:0 0 16px;padding-left:24px;font-size:var(--np-lead);line-height:1.6}
.st-steps li{padding:2px 0}

@media (min-width:1024px){
  .st-group{padding:28px}
  .st-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .st-wide{grid-column:1/-1}
  .st-submit{width:auto;min-width:300px}
}
`);
