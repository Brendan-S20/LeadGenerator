import type { ReactElement } from "react";
import { dollars, dollarsInput } from "@/app/_lib/shop/catalog-copy";
import {
  BLOCKER_LINE,
  BUYER_SCRUBBED_LINE,
  DELIVERY_HEADING,
  DELIVERY_INTRO,
  FULFILLMENT_LABEL,
  MARK_FULFILLED,
  MARK_PICKED_UP,
  ORDERS_EMPTY,
  ORDERS_HEADING,
  ORDERS_INTRO,
  ORDERS_UNAVAILABLE,
  ORDER_NOT_FOUND,
  OWNER_EMAIL_PENDING,
  OWNER_EMAIL_SENT,
  PARTLY_REFUNDED_LINE,
  PICKUP_LABEL,
  PICKUP_NOTE,
  READINESS_CLOSED,
  READINESS_OPEN,
  REFUND_NOTE,
  SETTINGS_HEADING,
  SETTINGS_INTRO,
  SETTINGS_UNAVAILABLE,
  SHIPPING_NOTE,
  STATUS_LABEL,
  TAX_CHOICE_LABEL,
  TAX_CHOSEN_LINE,
  TAX_HEADING,
  TAX_INTRO,
  TAX_NOT_CHOSEN_LINE,
  TAX_OFF_LABEL,
  TAX_OFF_NOTE,
  TAX_ON_LABEL,
  TAX_ON_NOTE,
  type SettingsMessage,
} from "@/app/_lib/shop/order-copy";
import type { OwnerOrderView, OwnerOrdersView } from "@/app/_lib/shop/orders";
import type { OwnerSettingsView } from "@/app/_lib/shop/settings";
import { ORDER_LIMITS, orderReference, statusChangeAllowed, type Order } from "@/lib/providers/db/shop-orders";

/**
 * The owner's checkout settings and orders (issue #177), pure renders for
 * /account/shop/settings, /account/shop/orders and one order, so a test
 * renders exactly what the owner sees. Plain forms posting to server
 * actions, no client script. Until the owner picks, neither tax radio is
 * preselected (Brendan, Nov 10 2026, 2:37 PM ET); once a choice is recorded
 * the form shows it checked, and the current choice is stated in words above
 * it with who-and-when (CustomerReady Product's gate on PR #193).
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export const ORDERS_CSS = `
.orders{padding:40px 20px 96px}
.orders header{margin-bottom:20px}
.orders header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px;color:var(--np-accent)}
.orders h1{margin:0 0 6px}
.orders .np-card{margin:0 0 20px}
.orders .np-h2{margin:0 0 12px}
.ord-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.ord-msg{margin:0 0 16px;padding:10px 12px;border-radius:var(--np-radius-s);border:1.5px solid var(--np-line)}
.ord-msg p{margin:0}
.ord-msg-ok{border-color:var(--np-accent)}
.ord-msg-error{border-color:var(--np-danger)}
.ord-ready{margin:0 0 12px;font-weight:800}
.ord-ready-list{margin:0 0 12px 18px;padding:0}
.ord-choice{display:block;padding:12px 14px;border:1.5px solid var(--np-line);border-radius:var(--np-radius-s);margin:0 0 10px;cursor:pointer}
.ord-choice input{margin-right:10px}
.ord-choice strong{display:block}
.ord-choice span{display:block;font-size:14px;color:var(--np-ink-muted);margin-top:4px}
.ord-grid{display:grid;grid-template-columns:1fr 140px;gap:10px 12px;align-items:end;margin:0 0 10px}
.ord-grid .np-field{margin:0}
.ord-grid .np-input{min-height:44px}
.orders textarea.np-input{min-height:100px;resize:vertical}
.ord-btn{min-height:44px;padding:8px 14px;font-size:14px}
.ord-list{list-style:none;margin:0;padding:0;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ord-list>li{display:grid;grid-template-columns:1fr auto;gap:6px 16px;align-items:center;padding:14px 16px;border-top:1px solid var(--np-line)}
.ord-list>li:first-child{border-top:0}
.ord-ref{font-weight:800;margin:0 0 2px}
.ord-sub{margin:0;font-size:14px;color:var(--np-ink-muted)}
.ord-badge{display:inline-block;font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:3px 8px;border-radius:var(--np-radius-pill);border:1.5px solid var(--np-edge)}
.ord-badge-refunded{border-color:var(--np-danger);color:var(--np-danger)}
.ord-lines{list-style:none;margin:0 0 12px;padding:0}
.ord-lines li{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--np-line)}
.ord-total{display:flex;justify-content:space-between;margin:0 0 6px}
.ord-total strong{font-weight:800}
.ord-addr{margin:0 0 12px;white-space:pre-line}
@media (max-width:520px){.ord-grid{grid-template-columns:1fr}.ord-list>li{grid-template-columns:1fr}}
`;

function Message({ message }: { message?: SettingsMessage }): ReactElement | null {
  if (!message) return null;
  return (
    <div className={`ord-msg ord-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
      <p>{message.line}</p>
    </div>
  );
}

export function whenText(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(at);
}

function Shell({ title, intro, backHref, backLabel, message, children }: { title: string; intro: string; backHref: string; backLabel: string; message?: SettingsMessage; children: ReactElement | ReactElement[] | null }): ReactElement {
  return (
    <main className="orders np-container-narrow">
      <style>{ORDERS_CSS}</style>
      <header>
        <a href={backHref} className="np-eyebrow">
          {backLabel}
        </a>
        <h1 className="np-h1">{title}</h1>
        <p className="np-body">{intro}</p>
      </header>
      <Message message={message} />
      {children}
    </main>
  );
}

// ------------------------------------------------------------- settings

export function SettingsView({ view, taxAction, deliveryAction, message, timeZone }: { view: OwnerSettingsView; taxAction: FormAction; deliveryAction: FormAction; message?: SettingsMessage; timeZone: string }): ReactElement {
  return (
    <Shell title={SETTINGS_HEADING} intro={SETTINGS_INTRO} backHref="/account" backLabel="Back to your account" message={message}>
      {view.kind !== "ready" ? (
        <p className="ord-note">{SETTINGS_UNAVAILABLE}</p>
      ) : (
        <>
          <section className="np-card" aria-labelledby="ord-ready-h">
            <h2 className="np-h2" id="ord-ready-h">
              Checkout
            </h2>
            {view.readiness.open ? (
              <p className="ord-ready" role="status" data-checkout="open">
                {READINESS_OPEN}
              </p>
            ) : (
              <>
                <p className="ord-ready" role="status" data-checkout="closed">
                  {READINESS_CLOSED}
                </p>
                <ul className="ord-ready-list">
                  {view.readiness.blockers.map((b) => (
                    <li key={b}>{BLOCKER_LINE[b]}</li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="np-card" aria-labelledby="ord-tax-h">
            <h2 className="np-h2" id="ord-tax-h">
              {TAX_HEADING}
            </h2>
            <p className="ord-note">{TAX_INTRO}</p>
            <p className="ord-note" data-tax-current={view.settings?.tax?.choice ?? "none"}>
              {view.settings?.tax
                ? TAX_CHOSEN_LINE.replace("{choice}", TAX_CHOICE_LABEL[view.settings.tax.choice]).replace("{when}", whenText(view.settings.tax.chosenAt, timeZone))
                : TAX_NOT_CHOSEN_LINE}
            </p>
            <form action={taxAction}>
              <input type="hidden" name="op" value="tax" />
              <label className="ord-choice" htmlFor="tax-on">
                <input type="radio" id="tax-on" name="tax" value="on" defaultChecked={view.settings?.tax?.choice === "on"} required />
                <strong>{TAX_ON_LABEL}</strong>
                <span>{TAX_ON_NOTE}</span>
              </label>
              <label className="ord-choice" htmlFor="tax-off">
                <input type="radio" id="tax-off" name="tax" value="off" defaultChecked={view.settings?.tax?.choice === "off"} required />
                <strong>{TAX_OFF_LABEL}</strong>
                <span>{TAX_OFF_NOTE}</span>
              </label>
              <button type="submit" className="np-btn np-btn-primary ord-btn">
                Save tax choice
              </button>
            </form>
          </section>

          <section className="np-card" aria-labelledby="ord-delivery-h">
            <h2 className="np-h2" id="ord-delivery-h">
              {DELIVERY_HEADING}
            </h2>
            <p className="ord-note">{DELIVERY_INTRO}</p>
            <form action={deliveryAction}>
              <input type="hidden" name="op" value="delivery" />
              <p className="ord-note">{SHIPPING_NOTE}</p>
              {[1, 2].map((n) => {
                const option = view.settings?.shipping[n - 1];
                return (
                  <div className="ord-grid" key={n}>
                    <div className="np-field">
                      <label className="np-label" htmlFor={`ship-${n}-label`}>
                        Shipping rate {n} label
                      </label>
                      <input id={`ship-${n}-label`} className="np-input" name={`ship_${n}_label`} defaultValue={option?.label ?? ""} maxLength={ORDER_LIMITS.shippingLabel} />
                    </div>
                    <div className="np-field">
                      <label className="np-label" htmlFor={`ship-${n}-price`}>
                        Price
                      </label>
                      <input id={`ship-${n}-price`} className="np-input" name={`ship_${n}_price`} inputMode="decimal" defaultValue={option ? dollarsInput(option.cents) : ""} />
                    </div>
                  </div>
                );
              })}
              <label className="ord-choice" htmlFor="pickup">
                <input type="checkbox" id="pickup" name="pickup" defaultChecked={view.settings?.pickup !== null && view.settings?.pickup !== undefined} />
                <strong>{PICKUP_LABEL}</strong>
                <span>{PICKUP_NOTE}</span>
              </label>
              <div className="np-field">
                <label className="np-label" htmlFor="pickup-instructions">
                  Pickup instructions
                </label>
                <textarea id="pickup-instructions" className="np-input" name="pickup_instructions" defaultValue={view.settings?.pickup?.instructions ?? ""} maxLength={ORDER_LIMITS.pickupInstructions} />
              </div>
              <button type="submit" className="np-btn np-btn-primary ord-btn">
                Save delivery options
              </button>
            </form>
          </section>
        </>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------- orders

function Badge({ order }: { order: Order }): ReactElement {
  return <span className={`ord-badge${order.status === "refunded" ? " ord-badge-refunded" : ""}`}>{STATUS_LABEL[order.status]}</span>;
}

export function OrdersListView({ view, message, timeZone }: { view: OwnerOrdersView; message?: SettingsMessage; timeZone: string }): ReactElement {
  return (
    <Shell title={ORDERS_HEADING} intro={ORDERS_INTRO} backHref="/account" backLabel="Back to your account" message={message}>
      {view.kind !== "ready" ? (
        <p className="ord-note">{ORDERS_UNAVAILABLE}</p>
      ) : view.orders.length === 0 ? (
        <p className="ord-note">{ORDERS_EMPTY}</p>
      ) : (
        <ul className="ord-list" data-orders="">
          {view.orders.map((o) => (
            <li key={o.id} data-order={o.id}>
              <div>
                <p className="ord-ref">
                  <a href={`/account/shop/orders/${o.id}`}>Order {orderReference(o.id)}</a>
                </p>
                <p className="ord-sub">
                  {whenText(o.paidAt, timeZone)} · {o.buyerName ?? "No name given"} · {dollars(o.totalCents)} · {FULFILLMENT_LABEL[o.fulfillment]}
                </p>
              </div>
              <Badge order={o} />
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}

export function OrderDetailView({ view, markAction, message, timeZone }: { view: OwnerOrderView; markAction: FormAction; message?: SettingsMessage; timeZone: string }): ReactElement {
  if (view.kind !== "ready") {
    return (
      <Shell title={ORDERS_HEADING} intro={ORDERS_INTRO} backHref="/account/shop/orders" backLabel="Back to orders" message={message}>
        <p className="ord-note">{view.kind === "not_found" ? ORDER_NOT_FOUND : ORDERS_UNAVAILABLE}</p>
      </Shell>
    );
  }
  const o = view.order;
  const canFulfill = statusChangeAllowed(o, "fulfilled");
  const canPickUp = statusChangeAllowed(o, "picked_up");
  return (
    <Shell title={`Order ${orderReference(o.id)}`} intro={`Paid ${whenText(o.paidAt, timeZone)}.`} backHref="/account/shop/orders" backLabel="Back to orders" message={message}>
      <section className="np-card" aria-labelledby="ord-status-h">
        <h2 className="np-h2" id="ord-status-h">
          Status
        </h2>
        <p className="ord-ready" data-order-status={o.status}>
          <Badge order={o} /> {FULFILLMENT_LABEL[o.fulfillment]}
        </p>
        {o.refundCents > 0 && o.status !== "refunded" ? <p className="ord-note">{PARTLY_REFUNDED_LINE.replace("{amount}", dollars(o.refundCents))}</p> : null}
        {o.fulfilledAt ? <p className="ord-note">Fulfilled {whenText(o.fulfilledAt, timeZone)}.</p> : null}
        {o.pickedUpAt ? <p className="ord-note">Picked up {whenText(o.pickedUpAt, timeZone)}.</p> : null}
        {o.refundedAt ? <p className="ord-note">Refunded {whenText(o.refundedAt, timeZone)}.</p> : null}
        {canFulfill || canPickUp ? (
          <form action={markAction}>
            <input type="hidden" name="id" value={o.id} />
            <input type="hidden" name="op" value={canFulfill ? "fulfilled" : "picked_up"} />
            <button type="submit" className="np-btn np-btn-primary ord-btn" data-mark={canFulfill ? "fulfilled" : "picked_up"}>
              {canFulfill ? MARK_FULFILLED : MARK_PICKED_UP}
            </button>
          </form>
        ) : null}
        <p className="ord-note">{REFUND_NOTE}</p>
        <p className="ord-note">{o.ownerNotifiedAt ? OWNER_EMAIL_SENT.replace("{when}", whenText(o.ownerNotifiedAt, timeZone)) : OWNER_EMAIL_PENDING}</p>
      </section>

      <section className="np-card" aria-labelledby="ord-items-h">
        <h2 className="np-h2" id="ord-items-h">
          Items
        </h2>
        <ul className="ord-lines">
          {o.lines.map((l, i) => (
            <li key={i}>
              <span>
                {l.qty} x {l.productName}
                {l.variantLabel ? ` (${l.variantLabel})` : ""}
                {l.personalization ? `, ${l.personalization}` : ""}
              </span>
              <span>{dollars(l.totalCents)}</span>
            </li>
          ))}
        </ul>
        <p className="ord-total">
          <span>Subtotal</span>
          <span>{dollars(o.subtotalCents)}</span>
        </p>
        <p className="ord-total">
          <span>{o.fulfillment === "ship" ? `Shipping${o.shippingLabel ? ` (${o.shippingLabel})` : ""}` : "Pickup"}</span>
          <span>{dollars(o.shippingCents)}</span>
        </p>
        <p className="ord-total">
          <span>Tax{o.taxChoice === "off" ? " (not charged)" : ""}</span>
          <span>{dollars(o.taxCents)}</span>
        </p>
        <p className="ord-total">
          <strong>Total</strong>
          <strong>{dollars(o.totalCents)}</strong>
        </p>
      </section>

      <section className="np-card" aria-labelledby="ord-buyer-h">
        <h2 className="np-h2" id="ord-buyer-h">
          {o.fulfillment === "ship" ? "Ship to" : "Pickup"}
        </h2>
        {o.buyerScrubbedAt ? (
          <p className="ord-note" data-buyer-scrubbed="">
            {BUYER_SCRUBBED_LINE.replace("{when}", whenText(o.buyerScrubbedAt, timeZone))}
          </p>
        ) : (
          <p className="ord-note">
            Buyer: {o.buyerName ?? "no name given"}
            {o.buyerEmail ? `, ${o.buyerEmail}` : ""}
          </p>
        )}
        {o.fulfillment === "ship" && o.address && !o.buyerScrubbedAt ? (
          <p className="ord-addr" data-address="">
            {[o.address.name, o.address.line1, o.address.line2, `${o.address.city}, ${o.address.state} ${o.address.postalCode}`.trim(), o.address.country].filter((x) => x && x.trim()).join("\n")}
          </p>
        ) : null}
        {o.fulfillment === "pickup" ? <p className="ord-addr" data-pickup="">{o.pickupInstructions ?? "Local pickup."}</p> : null}
      </section>
    </Shell>
  );
}
