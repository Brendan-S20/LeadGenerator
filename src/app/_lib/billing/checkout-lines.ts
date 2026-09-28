import { CHECKOUT_BUTTON_LABEL, CHECKOUT_LEFT_LINE, LIVE_CHECKOUT_BANNER, LIVE_CHECKOUT_BUTTON_LABEL, TEST_MODE_BANNER } from "./copy";

/**
 * The checkout page's mode-worded lines (docs/copy-funnel-spec.md 4 and 4.1;
 * docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live billing lines"),
 * keyed on the checkout session's OWN flag, recorded when the provider
 * created it. Pure.
 *
 *   test     the TEST MODE banner in the warning colors and "Start My Site,
 *            Test Mode", byte for byte as before.
 *   live     banner A in body colors and "Continue to Payment"; no card
 *            fields line.
 *   unknown  neither version, and no button: a session whose flag cannot be
 *            read cannot be submitted.
 * The order summary, the domain line and the error line do not vary by mode.
 */
export interface CheckoutLines {
  readonly banner: { readonly text: string; readonly tone: "test" | "body" } | null;
  readonly button: string | null;
}

export function checkoutLines(live: boolean | null): CheckoutLines {
  if (live === false) return { banner: { text: TEST_MODE_BANNER, tone: "test" }, button: CHECKOUT_BUTTON_LABEL };
  if (live === true) return { banner: { text: LIVE_CHECKOUT_BANNER, tone: "body" }, button: LIVE_CHECKOUT_BUTTON_LABEL };
  return { banner: null, button: null };
}

/** A checkout session's status, as the provider reads it now. */
export type CheckoutSessionStatus = "open" | "complete" | "expired";

/**
 * The provider capability the back-without-paying line needs: a read of the
 * checkout session's status (Stripe: GET /v1/checkout/sessions/:id,
 * `status`). NOT YET PROVIDED: no billing adapter has it (integrations-engineer,
 * stated in the sprint hh handback). Until one does, the line never renders.
 */
export interface CheckoutSessionStatusReader {
  checkoutSessionStatus(sessionId: string): Promise<CheckoutSessionStatus>;
}

/** The reader, when the registered billing provider offers one. */
export function statusReaderOf(billing: unknown): CheckoutSessionStatusReader | null {
  const fn = (billing as { checkoutSessionStatus?: unknown } | null)?.checkoutSessionStatus;
  return typeof fn === "function" ? (billing as CheckoutSessionStatusReader) : null;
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
