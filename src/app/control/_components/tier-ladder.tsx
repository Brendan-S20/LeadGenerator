import { TIERS, type Tier } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, GROWTH_RECOMMENDATION_LABEL, TIER_SUMMARIES, tierButtonLabel } from "@/app/_lib/billing/copy";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";

/**
 * The tier ladder, a designed object: three cards, one highlighted, on the
 * CustomerReady product palette (`docs/05-design-system.md` "10. The product
 * surface"). Full ladder, Growth highlighted, per the STATE.md contract and
 * business case 4.3; numbers and the highlight flag come from
 * `@/lib/providers/billing`'s `TIERS`, the one place a price may drift.
 * Growth's DOM-order note: Foundation first in source order (desktop reading
 * order), Growth reordered first at phone width by CSS `order`, not by
 * moving it in the markup, so the highlighted card is what a phone visitor
 * meets first without changing what a wider screen reads as the natural
 * left-to-right order.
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
}: {
  onAction?: (formData: FormData) => void | Promise<void>;
  anchorTo?: string;
}) {
  return (
    <div className="tier-ladder">
      <style>{CSS}</style>
      <ul className="tiers">
        {TIERS.map((tier) => (
          <li key={tier.id} className={tier.highlighted ? "tier tier-highlight" : "tier"} data-tier={tier.id}>
            {/* The unhighlighted cards carry the same badge, hidden. A
                spacer with a hand-picked height drifts the moment the badge
                does; the badge itself cannot. Hidden from the accessibility
                tree and from any screen reader, and dropped entirely at
                phone width where the cards stack and nothing has to line
                up. */}
            {tier.highlighted ? (
              <p className="np-badge badge">{GROWTH_RECOMMENDATION_LABEL}</p>
            ) : (
              <p className="np-badge badge badge-spacer" aria-hidden="true">
                {GROWTH_RECOMMENDATION_LABEL}
              </p>
            )}
            <h3 className="np-h3">{tier.name}</h3>
            <p className="price">${tier.priceUsd}/mo</p>
            <p className="np-small summary">{TIER_SUMMARIES[tier.id]}</p>
            {anchorTo ? (
              <a className="np-btn np-btn-primary np-btn-block" href={`${anchorTo}`}>
                {tierButtonLabel(tier.name)}
              </a>
            ) : onAction ? (
              <TierChooseForm tier={tier} onAction={onAction} />
            ) : null}
          </li>
        ))}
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
.tier-ladder{margin:8px 0}
.tiers{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(3,1fr)}
.tier{border:1.5px solid var(--np-line);border-radius:var(--np-radius-l);padding:20px;display:flex;flex-direction:column;gap:8px;background:var(--np-surface)}
.tier-highlight{border-color:var(--np-accent);border-width:2px;box-shadow:0 0 0 1px var(--np-accent) inset}
.tier .badge{align-self:flex-start}
.tier .badge-spacer{visibility:hidden}
.tier .price{margin:0;font-size:26px;font-weight:800;letter-spacing:-.01em}
.tier .summary{flex:1}
.tier form{margin-top:10px}
.tier a.np-btn,.tier form{margin-top:10px}
.footer{margin:16px 0 0;font-weight:700;color:var(--np-ink)}
.tier-ladder .np-disclosure{margin:6px 0 0}
@media (max-width:640px){
  .tiers{grid-template-columns:1fr}
  .tier-highlight{order:-1}
  .tier .badge-spacer{display:none}
}
`;
