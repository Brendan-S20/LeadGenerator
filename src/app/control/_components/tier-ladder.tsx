import type { CSSProperties } from "react";
import { TIERS, type BillingGate, type Tier } from "@/lib/providers/billing";
import {
  DISCLOSURE_GBP,
  GROWTH_RECOMMENDATION_LABEL,
  mayRecommend,
  TIER_LINEUPS,
  tierButtonLabel,
} from "@/app/_lib/billing/copy";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";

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
 *     "Choose {Tier}" as a plain anchor styled like the same button, per the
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
 */
export function TierLadder({
  onAction,
  anchorTo,
  gate,
}: {
  onAction?: (formData: FormData) => void | Promise<void>;
  anchorTo?: string;
  /** The billing gate the caller already read, so one render decides from one reading. Defaults to the env's. */
  gate?: BillingGate;
}) {
  const anyRecommended = TIERS.some(mayRecommend);
  void gate;
  // How many direct children each card has: the optional badge row, header,
  // price block, promise, rule, feature list, and the action row. Every card in one render has
  // the same count, so the CSS can span that many subgrid rows and put each
  // card's button on one shared row (see CSS below).
  const hasActionRow = Boolean(anchorTo || onAction || TIERS.some((tier) => !tier.available));
  const rows = 5 + (anyRecommended ? 1 : 0) + (hasActionRow ? 1 : 0);
  return (
    <div className="tier-ladder">
      <style>{CSS}</style>
      <ul className="tiers" style={{ "--tier-rows": rows } as CSSProperties}>
        {TIERS.map((tier) => {
          const recommended = mayRecommend(tier);
          const lineup = TIER_LINEUPS[tier.id];
          return (
            <li key={tier.id} className={recommended ? "tier tier-highlight" : "tier"} data-tier={tier.id}>
              {/* When a tier may be recommended, the other cards carry the
                  same badge, hidden, so the rows line up. When none may, no
                  badge renders at all, visible or hidden. */}
              {recommended ? (
                <p className="np-badge badge">{GROWTH_RECOMMENDATION_LABEL}</p>
              ) : anyRecommended ? (
                <p className="np-badge badge badge-spacer" aria-hidden="true">
                  {GROWTH_RECOMMENDATION_LABEL}
                </p>
              ) : null}
              <div className="tier-heading">
                <h3 className="np-h3">{tier.name}</h3>
                {!tier.available ? <span className="soon-pill">Coming soon</span> : null}
              </div>
              <div className="price-row">
                <p className="price">
                  <span>${tier.priceUsd}</span>
                  <span className="price-cadence">/mo</span>
                </p>
                {tier.futurePriceUsd ? <p className="future-price">moving to ${tier.futurePriceUsd}</p> : null}
              </div>
              <p className="np-small promise">{lineup.promise}</p>
              <div className="tier-rule" aria-hidden="true" />
              <div className="feature-block">
                {lineup.leadIn ? <p className="np-small lead-in">{lineup.leadIn}</p> : null}
                <ul className="feature-list">
                  {lineup.features.map((feature) => (
                    <li key={feature.text}>
                      <span className="feature-icon" aria-hidden="true" />
                      <span className="feature-text">
                        {feature.text}
                        {feature.planned ? <span className="planned-tag">Planned</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              {!tier.available ? (
                <button type="button" className="np-btn np-btn-ghost np-btn-block tier-unavailable" disabled>
                  Coming soon
                </button>
              ) : anchorTo ? (
                <a className="np-btn np-btn-primary np-btn-block" href={`${anchorTo}`}>
                  {tierButtonLabel(tier.name)}
                </a>
              ) : onAction ? (
                <TierChooseForm tier={tier} onAction={onAction} />
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="np-small footer">{LADDER_FOOTER}</p>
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
}: {
  tier: Tier;
  onAction: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <form action={onAction}>
      <input type="hidden" name="tier" value={tier.id} />
      <button type="submit" className="np-btn np-btn-primary np-btn-block">
        {tierButtonLabel(tier.name)}
      </button>
    </form>
  );
}

const CSS = `
/* Tokens only (docs/design/landing-system.md): the landing restyles the
   ladder further under #pricing; /claim and /account draw it from this. */
/* The ladder sizes itself from its own width, not the viewport: it sits in
   the 680px narrow column on /claim and /account and in the 1080px column on
   the landing page, so a viewport breakpoint cannot know whether three cards
   fit. */
.tier-ladder{margin:8px 0;container:tier-ladder / inline-size}
.tiers{list-style:none;margin:0;padding:0;display:grid;gap:0;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface);overflow:hidden}
.tier{padding:28px 24px;display:flex;flex-direction:column;gap:14px;background:var(--np-surface);min-width:0}
.tier+.tier{border-left:1px solid var(--np-line)}
.tier-highlight{border-color:var(--np-accent);border-width:2px;box-shadow:0 0 0 1px var(--np-accent) inset}
.tier .badge{align-self:flex-start}
.tier .badge-spacer{visibility:hidden}
.tier-heading{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.tier-heading .np-h3{font-size:20px;letter-spacing:0}
.soon-pill{flex:0 0 auto;display:inline-flex;align-items:center;min-height:24px;padding:0 9px;border:1px solid var(--np-line);border-radius:var(--np-radius-pill);font-size:12px;font-weight:700;color:var(--np-ink-muted);background:var(--np-surface-alt)}
.price-row{display:grid;gap:2px;align-content:start}
.tier .price{margin:0;display:flex;align-items:baseline;gap:6px;font-size:48px;line-height:1;font-weight:800;letter-spacing:0}
.price-cadence{font-size:14px;line-height:1.2;font-weight:700;color:var(--np-ink-muted)}
.future-price{margin:0;font-size:13px;line-height:1.4;color:var(--np-ink-muted)}
.promise{min-height:42px;color:var(--np-ink)}
.tier-rule{height:1px;background:var(--np-line)}
.feature-block{display:flex;flex-direction:column;gap:12px;flex:1}
.lead-in{font-weight:700;color:var(--np-ink-muted)}
.feature-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.feature-list li{display:grid;grid-template-columns:18px minmax(0,1fr);gap:9px;align-items:start;font-size:14px;line-height:1.45;color:var(--np-ink)}
.feature-icon{position:relative;width:16px;height:16px;margin-top:2px;border-radius:50%;background:var(--np-accent-tint);border:1px solid var(--np-line)}
.feature-icon::after{content:"";position:absolute;left:4px;top:3px;width:6px;height:9px;border:solid var(--np-accent);border-width:0 2px 2px 0;transform:rotate(45deg)}
.feature-text{min-width:0}
.planned-tag{display:inline-block;margin-left:6px;vertical-align:1px;padding:0 7px;border-radius:var(--np-radius-pill);background:var(--np-surface-alt);color:var(--np-ink-muted);font-size:12px;font-weight:700;line-height:1.35}
/* The choose button. "Choose Foundation" is the longest label now rendered; in the 680px
   column a card's content box is about 177px, and the shared .np-btn's 22px
   side padding left the label too little room, so it wrapped to two lines
   in earlier ladders (sprint gg). A full-width button centers its label, so the side padding
   only has to keep the label off the edge: 8px does that. The min-height
   (48px, tap target) is the shared .np-btn's and stays. */
.tier a.np-btn,.tier form{margin-top:10px}
.tier .tier-unavailable{margin:10px 0 0;min-height:48px;display:flex;align-items:center;justify-content:center;border:1px solid var(--np-line);border-radius:var(--np-radius-m);font-weight:800;color:var(--np-ink-muted)}
.tier .np-btn{padding-left:8px;padding-right:8px}
.tier form{display:flex}
.tier form .np-btn{flex:1}
/* Alignment that does not depend on the label fitting: each card becomes a
   subgrid spanning the ladder's shared rows (badge, heading, price, promise,
   rule, features, button), so every card's button sits on the same row and, stretched, at
   the same height, whatever font a visitor's system substitutes. The row
   count comes from the component as --tier-rows. Browsers without subgrid
   keep the flex column above, where terms{flex:1} pushes buttons to the
   card bottom. */
@supports (grid-template-rows:subgrid){
  .tier{display:grid;grid-row:span var(--tier-rows,6);grid-template-rows:subgrid;row-gap:14px;align-content:start}
}
.footer{margin:16px 0 0;font-weight:700;color:var(--np-ink)}
.tier-ladder .np-disclosure{margin:6px 0 0}
/* Stacked, one card per row, when three cards cannot hold the longest
   label on one line (under 660px of ladder), and on any phone as the
   fallback for browsers without container queries. */
@container tier-ladder (max-width:659px){
  .tiers{grid-template-columns:1fr}
  .tier+.tier{border-left:0;border-top:1px solid var(--np-line)}
  .tier{display:flex;grid-row:auto}
  .tier-highlight{order:-1}
  .tier .badge-spacer{display:none}
}
@media (max-width:640px){
  .tiers{grid-template-columns:1fr}
  .tier+.tier{border-left:0;border-top:1px solid var(--np-line)}
  .tier{display:flex;grid-row:auto}
  .tier-highlight{order:-1}
  .tier .badge-spacer{display:none}
}
`;
