/**
 * Structured logging for the billing adapter, closed-scalar the same way
 * `places/log.ts` is: no field for a webhook body, no field for a card, no
 * field for a customer's name. A tenant slug and a session id are the
 * adapter's own identifiers, not a customer's personal data, so both are
 * safe here.
 */

import type { BillingErrorKind } from "./errors";
import type { TierId } from "./tiers";

export type BillingLogEvent = "billing.ok" | "billing.retry" | "billing.error";

export interface BillingLogRecord {
  readonly event: BillingLogEvent;
  readonly op:
    | "createCheckoutSession"
    | "readShopAddonPrice"
    | "deliverEvent"
    | "retrieveSession"
    | "retrieveSubscription"
    | "listCustomerBalance"
    | "creditCustomerBalance"
    | "clearShopCredit"
    | "cancelSubscription"
    | "pauseSubscription"
    | "resumeSubscription"
    | "inspectSubscription"
    | "setExtraLocationQuantity"
    | "readPortalConfiguration"
    | "createPortalSession"
    | "readCheckoutStatus"
    | "retrieveInvoice"
    | "findCheckoutSession"
    | "readCheckoutContext"
    | "listCheckoutSessions"
    | "readCheckoutLines"
    | "readCheckoutReceipt"
    | "previewPlanChange"
    | "changePlan"
    | "receiveWebhook";
  readonly attempt: number;
  readonly ms: number;
  readonly status?: number;
  readonly sessionId?: string;
  readonly tenantSlug?: string;
  readonly tier?: TierId;
  readonly errorKind?: BillingErrorKind;
  /** Stripe's own error code (`resource_missing` and kin), an identifier, never its message. */
  readonly stripeCode?: string;
  /** Which key mode the call ran under. Never the key. */
  readonly mode?: "test" | "live";
  /** `receiveWebhook` only: what became of the delivery. */
  readonly webhook?: "refused" | "ignored" | "delivered";
  /** `receiveWebhook` only: why, as a fixed identifier (`mismatch`, `unhandled_type`), never a body field. */
  readonly reason?: string;
  /** `receiveWebhook` only: Stripe's event id and type, both identifiers. */
  readonly eventId?: string;
  readonly eventType?: string;
}

export type BillingLogger = (record: BillingLogRecord) => void;

/**
 * Failures and retries only, the same default as Places: a successful
 * checkout is unremarkable, and a logger that recorded one per session would
 * bury the failures it exists to surface.
 */
export const defaultBillingLogger: BillingLogger = (record) => {
  if (record.event === "billing.ok") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentBillingLogger: BillingLogger = () => {};
