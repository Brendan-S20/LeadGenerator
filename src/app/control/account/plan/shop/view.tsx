import type { ShopAddonPreview } from "@/lib/providers/billing";
import { PLAN_CHANGE_TEST_LINE } from "@/app/_lib/billing/plan-change-copy";
import { PLAN_EXTRAS_COPY } from "@/app/_lib/billing/copy";
import { SHOP_ADDON_FIELD, SHOP_ADDON_FIELD_VALUE } from "@/app/_lib/billing/plan-extras";
import {
  SHOP_ADDON_ADD_BUTTON,
  SHOP_ADDON_BACK,
  SHOP_ADDON_LINES,
  SHOP_ADDON_NO_PREVIEW_LINE,
  SHOP_ADDON_REMOVE_BUTTON,
  shopAddonAddLine,
  shopAddonRemoveLine,
} from "@/app/_lib/billing/shop-addon-copy";
import { ACCOUNT_CSS } from "../../view";

type FormAction = (formData: FormData) => void | Promise<void>;

/**
 * The add-on confirm page's markup, a pure render. The button renders only
 * with a preview in hand, and only for an amount in USD. Adding keeps the
 * unticked box the owner has to tick.
 */
export function ShopAddonView({ preview, action, expired = false }: { preview: ShopAddonPreview | null; action: FormAction; expired?: boolean }) {
  const ready = preview !== null && preview.currency === "usd";
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <style>{CSS}</style>
      <header>
        <a href="/account" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">Shop</h1>
      </header>
      {ready && expired ? (
        <p className="np-error" role="alert">
          {SHOP_ADDON_LINES.stale}
        </p>
      ) : null}
      {ready ? (
        <section className="np-card shop-addon">
          {preview.test ? (
            <p className="shop-test">
              <span className="test-marker">TEST</span> {PLAN_CHANGE_TEST_LINE}
            </p>
          ) : null}
          <p className="np-body shop-amount">{preview.on ? shopAddonAddLine(preview.amountCents, preview.due) : shopAddonRemoveLine(preview.amountCents, preview.due)}</p>
          <form action={action} className="shop-actions">
            <input type="hidden" name="addon" value={preview.on ? "add" : "remove"} />
            <input type="hidden" name="prorationDate" value={preview.prorationDate.toISOString()} />
            {preview.due ? <input type="hidden" name="due" value={preview.due} /> : null}
            {preview.on ? null : <input type="hidden" name="credit" value={preview.amountCents} />}
            {preview.on ? (
              <label className="np-small shop-agree">
                <input type="checkbox" name={SHOP_ADDON_FIELD} value={SHOP_ADDON_FIELD_VALUE} required /> {PLAN_EXTRAS_COPY.shopCheckbox}
              </label>
            ) : null}
            <button type="submit" className="np-btn np-btn-primary">
              {preview.on ? SHOP_ADDON_ADD_BUTTON : SHOP_ADDON_REMOVE_BUTTON}
            </button>
            <a href="/account?tab=plan#shop-addon" className="np-btn np-btn-ghost">
              {SHOP_ADDON_BACK}
            </a>
          </form>
        </section>
      ) : (
        <section className="np-card shop-addon">
          <p className="np-body">{SHOP_ADDON_NO_PREVIEW_LINE}</p>
          <a href="/account?tab=plan#shop-addon" className="np-btn np-btn-ghost">
            {SHOP_ADDON_BACK}
          </a>
        </section>
      )}
    </main>
  );
}

const CSS = `
.shop-addon{display:grid;gap:14px}
.shop-addon p{margin:0}
.shop-test{font-size:14px}
.shop-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:6px}
.shop-agree{flex:1 0 100%;display:flex;gap:8px;align-items:center;min-height:44px}
@media (max-width:640px){
  .shop-actions{flex-direction:column;flex-wrap:nowrap;align-items:stretch}
  .shop-agree{flex:none}
  .shop-actions .np-btn{text-align:center}
}
`;
