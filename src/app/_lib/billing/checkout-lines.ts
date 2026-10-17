import type { BillingProvider, CheckoutSessionStatus } from "@/lib/providers";
import {
  CHECKOUT_BUTTON_LABEL,
  CHECKOUT_LEFT_LINE,
  FAKE_CHECKOUT_BUTTON_LABEL,
  FAKE_TEST_MODE_BANNER,
  LIVE_CHECKOUT_BANNER,
  LIVE_CHECKOUT_BUTTON_LABEL,
  TEST_MODE_BANNER,
} from "./copy";

/**
 * The checkout page's mode-worded lines (docs/copy-funnel-spec.md 4 and 4.1;
 * docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live billing lines"),
 * keyed on the checkout session's OWN flag, recorded when the provider
 * created it, and on whether a hosted page follows the button. Pure.
 *
 *   test, hosted  a Stripe test session: the TEST MODE banner naming Stripe's
 *                 test page, and "Continue to Payment, Test Mode".
 *   test, fake    the fake's session (files mode): no Stripe page follows, so
 *                 its own TEST MODE banner and "Confirm Plan, Test Mode".
 *   live          banner A in body colors and "Continue to Payment"; no card
 *                 fields line.
 *   unknown       neither version, and no button: a session whose flag cannot
 *                 be read cannot be submitted.
 * No version says the button starts a site. The order summary, the domain
 * line, the cancel line and the error line do not vary by mode.
 */
export interface CheckoutLines {
  readonly banner: { readonly text: string; readonly tone: "test" | "body" } | null;
  readonly button: string | null;
}

export function checkoutLines(live: boolean | null, hosted: boolean): CheckoutLines {
  if (live === false && hosted) return { banner: { text: TEST_MODE_BANNER, tone: "test" }, button: CHECKOUT_BUTTON_LABEL };
  if (live === false) return { banner: { text: FAKE_TEST_MODE_BANNER, tone: "test" }, button: FAKE_CHECKOUT_BUTTON_LABEL };
  if (live === true) return { banner: { text: LIVE_CHECKOUT_BANNER, tone: "body" }, button: LIVE_CHECKOUT_BUTTON_LABEL };
  return { banner: null, button: null };
}

/**
 * The one provider capability the back-without-paying line needs: the
 * provider's own read of the checkout session's status
 * (`BillingProvider.checkoutSessionStatus`; Stripe: GET
 * /v1/checkout/sessions/:id, `status`).
 */
export interface CheckoutSessionStatusReader {
  checkoutSessionStatus(sessionId: string): Promise<CheckoutSessionStatus>;
}

/** The reader, when the registered billing provider offers the read (both adapters do; the interface marks it optional). */
export function statusReaderOf(billing: BillingProvider | null | undefined): CheckoutSessionStatusReader | null {
  const read = billing?.checkoutSessionStatus;
  return read ? { checkoutSessionStatus: (sessionId) => read.call(billing, sessionId) } : null;
}

/**
 * "You left the payment page. Nothing was charged." Only on the cancel return
 * (`returned`), and only when the provider read, made now, says the session
 * is open or expired. Never on `complete`, never on a failed read or no
 * reader, and never from the URL parameter alone, since anyone can type one.
 */
export async function backWithoutPayingLine(sessionId: string, returned: boolean, reader: CheckoutSessionStatusReader | null): Promise<string | null> {
  if (!returned || !reader) return null;
  try {
    const status = await reader.checkoutSessionStatus(sessionId);
    return status === "open" || status === "expired" ? CHECKOUT_LEFT_LINE : null;
  } catch {
    return null;
  }
}
