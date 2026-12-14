import { billingGateOf, TIERS, type BillingGate } from "@/lib/providers/billing";
import {
  compareGroups,
  FEATURE_CONDITIONS,
  FEATURE_TAG_LABELS,
  openStatusLabel,
  PRICING_PAGE,
  pricingFaq,
  type CompareCell,
  type FeatureConditions,
} from "@/app/_lib/billing/copy";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { TIER_NOT_FOR_SALE } from "./tier-ladder";
import { planExtrasOf, type PlanExtras } from "@/app/_lib/billing/plan-extras";

/**
 * The landing band's full comparison table and pricing questions, under the
 * three cards (.helm/refs-redesign/analysis.md: Durable, Jobber, Linear and
 * Vercel all bridge from cards to a grouped table). Rows restate
 * TIER_LINEUPS items; Planned items stay tagged Planned. Rows come from
 * `compareGroups`, the same conditions the cards read, so a cell never says
 * included what the card tags Coming soon (PS6).
 */
export function PricingCompare({
  conditions = FEATURE_CONDITIONS,
  gate,
  extras,
}: {
  conditions?: FeatureConditions;
  /** Issue #181: the flagged store and social rows and questions. Today's flags by default; tests pass their own. */
  extras?: PlanExtras;
  /** The billing gate the caller already read (issue #53: the open pill). Defaults to the env's. */
  gate?: BillingGate;
}) {
  const openLabel = openStatusLabel((gate ?? billingGateOf()) === "live", START_FORM_LIVE);
  const planExtras = extras ?? planExtrasOf();
  return (
    <div className="pc">
      <style>{CSS}</style>
      <h3 className="np-h2 pc-heading">{PRICING_PAGE.compareHeading}</h3>
      <div className="pc-scroll">
        <table className="pc-table">
          <thead>
            <tr>
              <th scope="col" className="pc-first">
                <span className="pc-sr">{PRICING_PAGE.compareFirstColumn}</span>
              </th>
              {TIERS.map((tier) => (
                <th key={tier.id} scope="col" className={tier.available ? "pc-plan pc-open" : "pc-plan"}>
                  <span className="pc-plan-name">{tier.name}</span>
                  <span className="pc-plan-price">${tier.priceUsd}/mo</span>
                  <span className={tier.available ? "pc-status pc-status-open" : "pc-status"}>
                    {tier.available ? openLabel : TIER_NOT_FOR_SALE}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          {compareGroups(conditions, planExtras).map((group) => (
            <tbody key={group.title}>
              <tr className="pc-group">
                <th scope="colgroup" colSpan={TIERS.length + 1}>
                  {group.title}
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row" className="pc-first">
                    {row.label}
                  </th>
                  {TIERS.map((tier) => (
                    <td key={tier.id} className={tier.available ? "pc-open" : undefined}>
                      <Cell cell={row.cells[tier.id]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="pc-faq">
        <h3 className="np-h2 pc-heading">{PRICING_PAGE.faqHeading}</h3>
        <div className="pc-faq-list">
          {pricingFaq(conditions, planExtras).map((item) => (
            <details key={item.q} className="pc-faq-item">
              <summary>
                <span className="pc-faq-q">{item.q}</span>
              </summary>
              <div className="pc-faq-a">{item.a}</div>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

function Cell({ cell }: { cell: CompareCell }) {
  if (cell === true) return <span className="pc-check" role="img" aria-label={PRICING_PAGE.included} />;
  if (cell === false)
    return <span className="pc-dash" role="img" aria-label={PRICING_PAGE.notIncluded} />;
  if (cell === "planned") return <span className="planned-tag pc-planned">{FEATURE_TAG_LABELS.planned}</span>;
  if (cell === "coming_soon") return <span className="planned-tag pc-planned pc-coming">{FEATURE_TAG_LABELS.coming_soon}</span>;
  return <span className="pc-value">{cell}</span>;
}

// PR #161 spacing pass: cards to table and table to questions share --np-band-s, and each
// sub-heading sits --np-gap above its block, so the band keeps one rhythm at 390 and 1280.
// The site header is sticky and 65px tall (product-surface: a 64px row plus a 1px border).
// .pc-scroll scrolls horizontally, and that box is what a sticky thead measures from, so
// top:65px inside it covers the first rows and the plan names still scroll away. Where the
// table fits, the box stops scrolling (visible, then clip so the 20px corners stay) and the
// thead sticks at 65px. From 641px to 699px the table is wider than the column, so the
// thead stays at the top of the box.
// Issue #386: below 640px a plan column is about a fifth of the viewport, and "Foundation"
// at a fixed 12.5px needed about 71px, so phones under about 410px cut it mid-word. The name
// now scales with the viewport to fit its column, up to the same 12.5px.
// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// #396: at 12px "business" needs 52.5px, and a 320px phone left each plan cell 45px, so
// "2 business days" ran past the card edge. Below 375 the label column and cell padding
// give a little back and the values drop to 11px.
const CSS = `
.pc{margin-top:var(--np-band-s)}
.pc-heading{margin:0 0 var(--np-gap);font-size:28px;line-height:1.2;letter-spacing:-.01em;text-align:center}
.pc-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface)}
.pc-table{width:100%;min-width:640px;border-collapse:separate;border-spacing:0;font-size:14px;line-height:1.4;color:var(--np-ink)}
.pc-table th,.pc-table td{padding:12px 16px;border-bottom:1px solid var(--np-line);text-align:center;vertical-align:middle}
.pc-table .pc-first{text-align:left;font-weight:500;width:40%;position:sticky;left:0;background:var(--np-surface);z-index:1}
.pc-table thead th{position:sticky;top:0;background:var(--np-surface);z-index:2;padding:18px 16px;border-bottom:1px solid var(--np-line)}
.pc-table thead .pc-first{z-index:3}
.pc-plan-name{display:block;font-size:16px;font-weight:800}
.pc-plan-price{display:block;margin-top:2px;font-size:14px;font-weight:600;color:var(--np-ink-muted)}
.pc-status{display:inline-block;margin-top:8px;padding:2px 9px;border:1px solid var(--np-line);border-radius:var(--np-radius-pill);font-size:11px;font-weight:700;color:var(--np-ink-muted);background:var(--np-surface-alt);white-space:nowrap}
.pc-status-open{border-color:var(--np-accent);background:var(--np-accent);color:#fff}
.pc-table td.pc-open,.pc-table th.pc-open{background:var(--np-accent-tint)}
.pc-group th{padding:22px 16px 8px;text-align:left;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--np-ink-muted);background:var(--np-surface-alt)}
.pc-table tbody tr:last-child th,.pc-table tbody tr:last-child td{border-bottom:1px solid var(--np-line)}
.pc-check{display:inline-block;position:relative;width:18px;height:18px;border-radius:50%;background:var(--np-accent-tint);vertical-align:middle}
.pc-open .pc-check{background:var(--np-surface)}
.pc-check::after{content:"";position:absolute;left:6px;top:3px;width:5px;height:9px;border:solid var(--np-accent);border-width:0 2px 2px 0;transform:rotate(45deg)}
.pc-dash{display:inline-block;width:12px;height:2px;border-radius:1px;background:var(--np-ink-muted);opacity:.45;vertical-align:middle}
.pc-value{font-weight:600}
.pc .pc-planned{margin-left:0}
.pc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pc-faq{margin:var(--np-band-s) auto 0;max-width:760px}
.pc-faq-list{border-top:1px solid var(--np-line)}
.pc-faq-item{border-bottom:1px solid var(--np-line)}
.pc-faq-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:18px 4px;min-height:44px}
.pc-faq-item summary::-webkit-details-marker{display:none}
.pc-faq-item summary::after{content:"";flex:0 0 auto;width:28px;height:28px;border-radius:50%;border:1.5px solid var(--np-line);background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat,linear-gradient(var(--np-accent),var(--np-accent)) center/2px 12px no-repeat}
.pc-faq-item[open] summary::after{background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat}
@media (forced-colors:active){
.pc-faq-item summary::after{forced-color-adjust:none;border-color:CanvasText;background:linear-gradient(CanvasText,CanvasText) center/12px 2px no-repeat,linear-gradient(CanvasText,CanvasText) center/2px 12px no-repeat}
.pc-faq-item[open] summary::after{border-color:CanvasText;background:linear-gradient(CanvasText,CanvasText) center/12px 2px no-repeat}
}
.pc-faq-q{font-size:17px;font-weight:700;line-height:1.35;color:var(--np-ink)}
.pc-faq-a{margin:0;padding:0 44px 18px 4px;font-size:15px;line-height:1.55;color:var(--np-ink-muted)}
@media (min-width:700px){
  .pc-scroll{overflow:visible;overflow:clip}
  .pc-table thead th{top:65px}
}
@media (max-width:640px){
  .pc-heading{font-size:22px;text-align:left}
  .pc-scroll{overflow:visible;overflow:clip}
  .pc-table{min-width:0;table-layout:auto;font-size:13px}
  .pc-table thead th:not(.pc-first){width:20.66%}
  .pc-table .pc-first{overflow-wrap:anywhere}
  .pc-table th,.pc-table td{padding:10px 6px}
  .pc-table .pc-first{width:38%;padding-left:12px;position:static}
  .pc-table thead th{top:65px;padding:14px 2px;vertical-align:top}
  .pc-plan-name{font-size:clamp(9px,calc(3.6vw - 2.5px),12.5px);letter-spacing:-.01em}
  .pc-plan-price{font-size:11.5px}
  .pc-status{padding:2px 5px;font-size:10px;line-height:1.2;white-space:normal}
  .pc-value{font-size:12px}
  .pc-group th{padding:18px 12px 8px}
  .pc .planned-tag{padding:1px 5px;font-size:10px}
  .pc .pc-coming{white-space:normal}
}
@media (max-width:374px){
  .pc-table .pc-first{width:36%}
  .pc-table thead th:not(.pc-first){width:21.33%}
  .pc-table td{padding-left:4px;padding-right:4px}
  .pc-value{font-size:11px}
}
`;
