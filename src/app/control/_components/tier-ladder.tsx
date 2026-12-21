import type { CSSProperties } from "react";
import { billingGateOf, tierSellable, TIERS, type BillingGate, type Tier, type TierSale } from "@/lib/providers/billing";
import {
  anchorButtonLabel,
  DISCLOSURE_GBP,
  FEATURE_CONDITIONS,
  FEATURE_TAG_LABELS,
  GROWTH_RECOMMENDATION_LABEL,
  mayRecommend,
  openStatusLabel,
  PLAN_EXTRAS_COPY,
  PRICING_PAGE,
  shopAddonNote,
  START_BUTTON_NOTE,
  tierButtonLabel,
  tierLineup,
  trustItems,
  type FeatureConditions,
} from "@/app/_lib/billing/copy";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";
import { planAnchor } from "@/app/_lib/page-meta";
import type { PackId } from "@/lib/industry/packs";
import { planExtrasOf, SHOP_ADDON_FIELD, SHOP_ADDON_FIELD_VALUE, type PlanExtras } from "@/app/_lib/billing/plan-extras";

/**
 * The tier ladder, a designed object: three cards on the CustomerReady
 * product palette (`docs/05-design-system.md` "10. The product surface").
 * Numbers and the highlight flag come from `@/lib/providers/billing`'s
 * `TIERS`, the one place a price may drift.
 *
 * The priced-surface rule (docs/03 INV-28, ruling 2026-09-27, sprint gg,
 * items 7 and 9): the two-element ladder line renders once, above the cards;
 * each card carries its ship line and, as a separate and visibly secondary
 * element, its "Coming, not included yet:" line, never merged. No tier is
 * singled out (badge, accent border, or phone-first reordering) unless
 * `mayRecommend` allows it (PS5). The highlighted card's phone-first
 * reordering by CSS `order` rides on the same class, so it goes with it.
 *
 * Three ways a card's button can end up on the page, never more than one at
 * once:
 *   - `onAction`: names a server action, renders a real "Choose {Tier}"
 *     submit button posting a hidden `tier` field. The interactive picker,
 *     `/account` in state "claimed" or "canceled".
 *   - `anchorTo`: an anonymous visitor has nothing to submit yet. Renders
 *     `anchorButtonLabel` (issue #26: it lands on the waitlist form, not a
 *     purchase; issue #53: /start once that is live; issue #131: a request,
 *     not the waitlist, while live billing has the pill at "For sale now")
 *     as a plain anchor styled like the same button, per the
 *     queen's routing decision (docs/copy-funnel-spec.md section 8.4): the
 *     front-house landing page's ladder scrolls to `#get-started` rather
 *     than posting anywhere.
 *   - Neither: no button at all. `/claim/<slug>` shows the ladder for
 *     context only; choosing a tier there means picking up the email form
 *     below it, not a button on the card itself.
 *
 * No strikethrough pricing anywhere, per growth: this ladder has never
 * displayed a discounted price next to a crossed out one and does not start
 * here.
 *
 * Issue #62: `sale` (with `onAction` only) is which tiers this deployment
 * sells (`checkoutTierSale`). A tier that is not `available` but is sold here,
 * which happens only in Stripe test mode with BILLING_TEST_TIERS_OPEN or the
 * local fake, gets a real Choose button and a "Test mode" pill in place of
 * the not-for-sale pill. Without `onAction` (the landing, /claim) nothing changes.
 *
 * Items and the promise come from `tierLineup`, which tags an item Coming
 * soon while the condition that makes it true is unmet (PS1, PS6), in the
 * place and style of the Planned tag.
 */
/**
 * Issue #72: what a card or table column says for a tier this deployment does
 * not sell. Issue #625: Growth and Command carry it until their features are
 * live and verified; it states the fact and never promises a date, so it
 * cannot read as "Coming soon" beside a buyable plan.
 */
export const TIER_NOT_FOR_SALE = "Not for sale yet";

export function TierLadder({
  onAction,
  anchorTo,
  gate,
  compact = false,
  conditions = FEATURE_CONDITIONS,
  sale = "available_only",
  shopAddon = false,
  extras,
  pack,
}: {
  onAction?: (formData: FormData) => void | Promise<void>;
  anchorTo?: string;
  /** The billing gate the caller already read, so one render decides from one reading. Defaults to the env's. */
  gate?: BillingGate;
  /** The landing band: cards list only their key items; the comparison table below carries the rest. */
  compact?: boolean;
  /** Today's flags by default; tests pass their own. */
  conditions?: FeatureConditions;
  /** Which tiers `onAction` may choose. Defaults to the available ones. */
  sale?: TierSale;
  /** Issue #181: each Choose form carries the unticked store add-on box (`shopAddonOffered`). Needs `onAction`. */
  shopAddon?: boolean;
  /** Issue #181: the flagged store and social lines. Today's flags by default; tests pass their own. */
  extras?: PlanExtras;
  /**
   * Issue #66: the signed-in buyer's pack, when known. A pack whose photo slots
   * take no before and after drops the pair line (`tierLineup`). Absent on the
   * public page, where the line names the trades it covers.
   */
  pack?: PackId | null;
}) {
  const planExtras = extras ?? planExtrasOf();
  const addonNote = shopAddonNote(planExtras);
  const anyRecommended = TIERS.some(mayRecommend);
  // Issue #53: the open pill reads "For sale now" only while live billing is on; #75: "Taking requests" once the start form is live.
  const billingLive = (gate ?? billingGateOf()) === "live";
  const openLabel = openStatusLabel(billingLive, START_FORM_LIVE);
  // Issue #131: the anchor's label reads the same two inputs as the pill.
  const anchorLabel = anchorButtonLabel(billingLive, START_FORM_LIVE);
  // Badge row (when any), heading, price, pitch, action, items: every card
  // spans the same subgrid rows so prices, buttons and lists line up across
  // cards even when one pitch runs longer than the others.
  const rows = 5 + (anyRecommended ? 1 : 0);
  return (
    <div className="tier-ladder">
      <style>{CSS}</style>
      {addonNote || shopAddon ? <style>{ADDON_CSS}</style> : null}
      <ul className="tiers" style={{ "--tier-rows": rows } as CSSProperties}>
        {TIERS.map((tier) => {
          const recommended = mayRecommend(tier);
          const lineup = tierLineup(tier.id, conditions, planExtras, pack);
          const features = compact ? lineup.features.filter((feature) => feature.key) : lineup.features;
          const testOnly = !tier.available && onAction !== undefined && !anchorTo && tierSellable(tier.id, sale);
          const classes = ["tier", recommended ? "tier-highlight" : "", tier.available || testOnly ? "tier-open" : "tier-soon"].filter(Boolean).join(" ");
          return (
            <li key={tier.id} className={classes} data-tier={tier.id} id={planAnchor(tier.id)}>
              {recommended ? (
                <p className="np-badge badge">{GROWTH_RECOMMENDATION_LABEL}</p>
              ) : anyRecommended ? (
                <p className="np-badge badge badge-spacer" aria-hidden="true">
                  {GROWTH_RECOMMENDATION_LABEL}
                </p>
              ) : null}
              <div className="tier-heading">
                <h3 className="np-h3">{tier.name}</h3>
                {tier.available ? (
                  <span className="status-pill status-open">{onAction && !anchorTo ? PRICING_PAGE.statusForSale : openLabel}</span>
                ) : testOnly ? (
                  <span className="status-pill soon-pill">{PRICING_PAGE.statusTestOnly}</span>
                ) : (
                  <span className="status-pill soon-pill">{TIER_NOT_FOR_SALE}</span>
                )}
              </div>
              <div className="price-row">
                <p className="price">
                  <span>${tier.priceUsd}</span>
                  <span className="price-cadence">/mo</span>
                </p>
              </div>
              <p className="np-small promise">{lineup.promise}</p>
              {testOnly && onAction ? (
                <TierChooseForm tier={tier} onAction={onAction} shopAddon={shopAddon} />
              ) : !tier.available ? (
                <button type="button" className="np-btn np-btn-ghost np-btn-block tier-unavailable" disabled>
                  {TIER_NOT_FOR_SALE}
                </button>
              ) : anchorTo ? (
                START_FORM_LIVE ? (
                  // One wrapper, so the button and its note share the card's action row.
                  <div className="tier-action">
                    <a className="np-btn np-btn-primary np-btn-block" href={`${anchorTo}`}>
                      {anchorLabel}
                    </a>
                    <p className="np-small tier-action-note">{START_BUTTON_NOTE}</p>
                  </div>
                ) : (
                  <a className="np-btn np-btn-primary np-btn-block" href={`${anchorTo}`}>
                    {anchorLabel}
                  </a>
                )
              ) : onAction ? (
                <TierChooseForm tier={tier} onAction={onAction} shopAddon={shopAddon} />
              ) : (
                <span className="tier-no-action" aria-hidden="true" />
              )}
              <div className="feature-block">
                {lineup.leadIn ? <p className="np-small lead-in">{lineup.leadIn}</p> : null}
                <ul className="feature-list">
                  {features.map((feature) => (
                    <li key={feature.text}>
                      <span className="feature-icon" aria-hidden="true" />
                      <span className="feature-text">
                        {feature.text}
                        {feature.tag === "planned" ? (
                          <span className="planned-tag">{FEATURE_TAG_LABELS.planned}</span>
                        ) : feature.tag === "coming_soon" ? (
                          <span className="planned-tag coming-tag">{FEATURE_TAG_LABELS.coming_soon}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
      {addonNote ? (
        <p className="np-small addon-note" data-addon="shop">
          {addonNote}
        </p>
      ) : null}
      {compact ? (
        <ul className="trust-row" data-compact="">
          {trustItems(conditions).map((item) => (
            <li key={item}>
              <span className="feature-icon" aria-hidden="true" />
              {item}
            </li>
          ))}
        </ul>
      ) : (
        <p className="np-small footer">{LADDER_FOOTER}</p>
      )}
      {/* Each card itemizes its own fee (the "$X/mo" line above). The
          binding DISCLOSURE_FEE string is tier-specific and appears once a
          tier is actually in context: the checkout page and the account
          page's active state. */}
      <p className="np-disclosure">{DISCLOSURE_GBP}</p>
    </div>
  );
}

function TierChooseForm({
  tier,
  onAction,
  shopAddon,
}: {
  tier: Tier;
  onAction: (formData: FormData) => void | Promise<void>;
  shopAddon: boolean;
}) {
  return (
    <form action={onAction} {...(shopAddon ? { className: "tier-form-addon" } : {})}>
      <input type="hidden" name="tier" value={tier.id} />
      {shopAddon ? (
        // Unticked by default: INV-28 ROSCA (2) (c), no pre-selected add-on.
        <label className="addon-choice">
          <input type="checkbox" name={SHOP_ADDON_FIELD} value={SHOP_ADDON_FIELD_VALUE} />
          <span>{PLAN_EXTRAS_COPY.shopCheckbox}</span>
        </label>
      ) : null}
      <button type="submit" className="np-btn np-btn-primary np-btn-block">
        {tierButtonLabel(tier.name)}
      </button>
    </form>
  );
}

// Tokens only (docs/design/landing-system.md). Three separate cards: name and
// status, price, one-line pitch, the button, then the items. The ladder sizes
// itself from its own width (container query), since it sits in the 680px
// column on /claim and /account and 1080px on the landing. Kept out of the CSS
// string so it never ships in the page (issue #269).
// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// PR #161 spacing pass: the trust row stacks left at 390, so its disclosure lines up with it.
const CSS = `
.tier-ladder{margin:8px 0;container:tier-ladder / inline-size}
.tiers{list-style:none;margin:0;padding:0;display:grid;gap:var(--np-gap);grid-template-columns:repeat(3,minmax(0,1fr));align-items:stretch}
.tier{position:relative;padding:28px 24px;display:flex;flex-direction:column;gap:16px;background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l);box-shadow:0 1px 2px rgba(20,32,26,.05),0 8px 24px -12px rgba(20,32,26,.12);min-width:0}
.tier-open{border-color:var(--np-accent);box-shadow:0 0 0 1px var(--np-accent),0 12px 32px -14px rgba(20,32,26,.28)}
.tier-highlight{border-color:var(--np-accent)}
.tier .badge{align-self:flex-start}
.tier .badge-spacer{visibility:hidden}
.tier-heading{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;min-width:0}
.tier-heading .np-h3{margin:0;font-size:20px;line-height:1.2;font-weight:800;letter-spacing:0}
.status-pill{flex:0 0 auto;display:inline-flex;align-items:center;min-height:24px;padding:0 10px;border-radius:var(--np-radius-pill);font-size:12px;font-weight:700;line-height:1;white-space:nowrap}
.status-open{background:var(--np-accent);color:#fff}
.soon-pill{border:1px solid var(--np-line);color:var(--np-ink-muted);background:var(--np-surface-alt)}
.price-row{display:grid;gap:4px;align-content:start;min-height:66px}
.tier .price{margin:0;display:flex;align-items:baseline;gap:4px;font-size:46px;line-height:1;font-weight:800;letter-spacing:-.02em}
.tier-soon .price{color:var(--np-ink-muted)}
.price-cadence{font-size:15px;line-height:1.2;font-weight:600;color:var(--np-ink-muted);letter-spacing:0}
.promise{margin:0;min-height:44px;font-size:15px;line-height:1.45;color:var(--np-ink)}
.feature-block{display:flex;flex-direction:column;gap:12px;flex:1;padding-top:18px;border-top:1px solid var(--np-line)}
.lead-in{margin:0;font-size:13px;font-weight:700;color:var(--np-ink)}
.feature-list{list-style:none;margin:0;padding:0;display:grid;gap:11px}
.feature-list li{display:grid;grid-template-columns:18px minmax(0,1fr);gap:10px;align-items:start;font-size:14px;line-height:1.45;color:var(--np-ink)}
.feature-icon{position:relative;display:inline-block;flex:0 0 auto;width:18px;height:18px;margin-top:1px;border-radius:50%;background:var(--np-accent-tint)}
.feature-icon::after{content:"";position:absolute;left:6px;top:3px;width:5px;height:9px;border:solid var(--np-accent);border-width:0 2px 2px 0;transform:rotate(45deg)}
.feature-text{min-width:0}
.planned-tag{display:inline-block;margin-left:6px;vertical-align:1px;padding:1px 7px;border:1px dashed var(--np-ink-muted);border-radius:var(--np-radius-pill);color:var(--np-ink-muted);font-size:11px;font-weight:700;line-height:1.35;letter-spacing:.02em;white-space:nowrap}
.tier form{display:flex;margin:0}
.tier form .np-btn{flex:1}
.tier .np-btn{padding-left:8px;padding-right:8px}
.tier .tier-unavailable{margin:0;min-height:48px;display:flex;align-items:center;justify-content:center;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:transparent;font-weight:700;color:var(--np-ink-muted);cursor:not-allowed}
.tier .np-btn.tier-unavailable:hover{background:transparent}
.tier-no-action{display:none}
.tier-action{display:flex;flex-direction:column;gap:8px}
.tier-action-note{margin:0;font-size:13px;line-height:1.45;text-align:center;color:var(--np-ink-muted)}
.footer{margin:16px 0 0;font-weight:700;color:var(--np-ink)}
.trust-row{list-style:none;margin:24px 0 0;padding:0;display:flex;flex-wrap:wrap;justify-content:center;gap:10px 28px}
.trust-row li{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;color:var(--np-ink)}
.tier-ladder .np-disclosure{margin:10px 0 0}
.trust-row[data-compact]+.np-disclosure{text-align:center}
@supports (grid-template-rows:subgrid){
  .tier{display:grid;grid-row:span var(--tier-rows,5);grid-template-rows:subgrid;row-gap:16px;align-content:start}
}
@container tier-ladder (max-width:719px){
  .tier{display:flex;grid-row:auto}
  .tiers{grid-template-columns:1fr;gap:var(--np-gap)}
  .tier .badge-spacer{display:none}
  .tier-highlight{order:-1}
  .price-row,.promise{min-height:0}
}
@media (max-width:640px){
  .tier{display:flex;grid-row:auto}
  .tiers{grid-template-columns:1fr;gap:var(--np-gap)}
  .tier{padding:24px 20px}
  .tier .badge-spacer{display:none}
  .tier-highlight{order:-1}
  .price-row,.promise{min-height:0}
  .trust-row{justify-content:flex-start;flex-direction:column;gap:10px}
  .trust-row[data-compact]+.np-disclosure{text-align:left}
}
`;

/** Issue #181: only while the store add-on shows, so the ladder's markup with SHOP_ENABLED off is what it was before. */
const ADDON_CSS = `
.tier form.tier-form-addon{flex-wrap:wrap;gap:10px}
.addon-choice{flex:1 0 100%;display:flex;align-items:center;gap:8px;min-height:44px;font-size:14px;font-weight:600;color:var(--np-ink);cursor:pointer}
.addon-choice input{width:18px;height:18px;margin:0;accent-color:var(--np-accent)}
.addon-note{margin:16px 0 0;font-size:14px;line-height:1.5;color:var(--np-ink)}
`;
