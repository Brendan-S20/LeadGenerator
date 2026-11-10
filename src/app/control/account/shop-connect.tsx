import type { ReactElement } from "react";
import {
  CONNECT_BUTTON,
  CONNECT_HEADING,
  CONNECT_INTRO,
  CONNECT_MESSAGES,
  CONNECT_NEEDS_INFO_LINE,
  CONNECT_STATUS_LABEL,
  CONNECT_STATUS_LINE,
  CONNECT_UNAVAILABLE_LINE,
} from "@/app/_lib/shop/copy";
import type { OwnerConnectView } from "@/app/_lib/shop/views";

type Action = (formData: FormData) => void | Promise<void>;

/** The line for `?shop=`, from fixed copy only. */
export function shopMessage(value: string | undefined): (typeof CONNECT_MESSAGES)[string] | undefined {
  return value && Object.prototype.hasOwnProperty.call(CONNECT_MESSAGES, value) ? CONNECT_MESSAGES[value] : undefined;
}

const CSS = `
.shop-own{margin:24px 0}
.shop-own .np-h2{margin:0 0 8px}
.shop-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.shop-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.shop-msg p{margin:0}
.shop-msg-ok{border-color:var(--np-accent)}
.shop-msg-error{border-color:var(--np-danger)}
.shop-status{margin:0 0 6px;font-weight:800}
.shop-own form{margin:12px 0 0}
.shop-own button{min-height:44px}
`;

/**
 * Stripe Connect on /account (issue #174). Renders nothing while
 * SHOP_ENABLED is off (the view is `hidden`). Shows a status word, never the
 * account id.
 */
export function ShopConnectSection({ view, connectAction, message }: { view: OwnerConnectView; connectAction: Action; message?: ReturnType<typeof shopMessage> }): ReactElement | null {
  if (view.kind === "hidden") return null;
  const button = view.kind === "ready" ? CONNECT_BUTTON[view.status] : null;
  return (
    <section className="shop-own np-card" id="shop" aria-labelledby="shop-h">
      <style>{CSS}</style>
      <h2 className="np-h2" id="shop-h">
        {CONNECT_HEADING}
      </h2>
      {message ? (
        <div className={`shop-msg shop-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      <p className="np-body">{CONNECT_INTRO}</p>
      {view.kind === "unavailable" ? (
        <p className="shop-note">{CONNECT_UNAVAILABLE_LINE}</p>
      ) : (
        <>
          <p className="shop-status" role="status" data-connect-status={view.status}>
            {CONNECT_STATUS_LABEL[view.status]}
          </p>
          <p className="shop-note">{CONNECT_STATUS_LINE[view.status]}</p>
          {view.needsInfo ? <p className="shop-note">{CONNECT_NEEDS_INFO_LINE}</p> : null}
          {button ? (
            <form action={connectAction}>
              <button type="submit" className="np-btn np-btn-primary" data-connect-button="">
                {button}
              </button>
            </form>
          ) : null}
        </>
      )}
    </section>
  );
}
