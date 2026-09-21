import { TIERS, type Tier } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, GROWTH_RECOMMENDATION_LABEL, TIER_SUMMARIES, tierButtonLabel } from "@/app/_lib/billing/copy";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";

/**
 * The tier ladder. Full ladder, Growth highlighted, per the STATE.md
 * contract and business case 4.3; numbers and the highlight flag come from
 * `@/lib/providers/billing`'s `TIERS`, the one place a price may drift.
 * Growth's DOM-order note: Foundation first in source order (desktop reading
 * order), Growth reordered first at phone width by CSS `order`, not by
 * moving it in the markup, so the highlighted card is what a phone visitor
 * meets first without changing what a wider screen reads as the natural
 * left-to-right order.
 *
 * `onAction`, when given, names a server action and renders a
 * "Choose {Tier}" button per card, posting a hidden `tier` field; the
 * brief's step 1 (/claim) shows the ladder for context only, and step 3's
 * interactive picker (/account, state "claimed" or "canceled") passes an
 * action. No strikethrough pricing anywhere, per growth: this ladder has
 * never displayed a discounted price next to a crossed out one and does not
 * start here.
 */
export function TierLadder({
  onAction,
}: {
  onAction?: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <div className="tier-ladder">
      <style>{CSS}</style>
      <ul className="tiers">
        {TIERS.map((tier) => (
          <li key={tier.id} className={tier.highlighted ? "tier tier-highlight" : "tier"} data-tier={tier.id}>
            {tier.highlighted ? <p className="badge">{GROWTH_RECOMMENDATION_LABEL}</p> : null}
            <h3>{tier.name}</h3>
            <p className="price">${tier.priceUsd}/mo</p>
            <p className="summary">{TIER_SUMMARIES[tier.id]}</p>
            {onAction ? <TierChooseForm tier={tier} onAction={onAction} /> : null}
          </li>
        ))}
      </ul>
      <p className="footer">{LADDER_FOOTER}</p>
      {/* Each card itemizes its own fee (the "$X/mo" line above). The
          binding DISCLOSURE_FEE string is tier-specific and appears once a
          tier is actually in context: the checkout page and the account
          page's active state. */}
      <p className="disclosure">{DISCLOSURE_GBP}</p>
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
      <button type="submit">{tierButtonLabel(tier.name)}</button>
    </form>
  );
}

const CSS = `
.tier-ladder{margin:24px 0}
.tiers{list-style:none;margin:0;padding:0;display:grid;gap:14px;grid-template-columns:repeat(3,1fr)}
.tier{border:1px solid #cfd6d2;border-radius:10px;padding:16px;display:flex;flex-direction:column;gap:6px}
.tier-highlight{border-color:#136a4e;border-width:2px;order:-1}
.badge{margin:0;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#136a4e}
.tier h3{margin:0;font-size:18px}
.tier .price{margin:0;font-size:22px;font-weight:700}
.tier .summary{margin:0;font-size:14px;color:#576460;flex:1}
.tier form{margin-top:8px}
.tier button{width:100%;padding:10px;border-radius:8px;border:1px solid #14201b;background:#14201b;color:#fff;font-size:15px}
.footer{font-size:13px;color:#576460;margin:12px 0 0;font-weight:600}
.disclosure{font-size:13px;color:#576460;margin:6px 0 0}
@media (max-width:640px){
  .tiers{grid-template-columns:1fr}
  .tier-highlight{order:-1}
}
@media (prefers-color-scheme:dark){
  .tier{border-color:#2c3a34}
  .tier button{background:#f2f4f3;color:#14201b;border-color:#f2f4f3}
}
`;
