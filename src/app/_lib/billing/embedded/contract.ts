/**
 * Embedded billing, the interface between the server (Ledger) and the pages
 * (Canvas). Types only. Every call acts on the signed-in account's own
 * subscription: no argument names a tenant, a session, a customer, a
 * subscription or a price. Plans are a TierId resolved server-side.
 * Client secrets are for the owner's browser only: never logged, never in a URL.
 */
import type { TierId } from "@/lib/providers/billing";

export type EmbeddedRefusal =
  | "signed_out"
  | "not_enabled"
  | "not_allowed"
  | "invalid_plan"
  | "terms_required"
  | "already_subscribed"
  | "checkout_open"
  | "pending_charges"
  | "preview_expired"
  | "card_declined"
  /** Past due, but the payment is already sent: nothing to pay while it is confirmed. */
  | "payment_pending"
  | "unavailable";

export type EmbeddedResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: EmbeddedRefusal };

/** Display facts for the billing page. No Stripe ids. Dates are ISO strings, money integer cents. */
export interface EmbeddedBillingView {
  readonly state: "none" | "confirming" | "active" | "past_due" | "canceled";
  readonly tier: TierId | null;
  readonly test: boolean;
  /** Set while a cancel is scheduled: the paid period's end. */
  readonly cancelAt: string | null;
  /** True only for a scheduled cancel the owner made on the billing page. Undo is offered only then. */
  readonly undoable: boolean;
  readonly nextChargeAt: string | null;
  readonly card: { readonly brand: string; readonly last4: string; readonly expMonth: number; readonly expYear: number } | null;
  readonly amountDueCents: number | null;
  /** Past due only: true while a sent payment is being confirmed, so no payment is offered. */
  readonly paymentPending?: boolean;
  readonly currency: string;
  readonly planTargets: readonly TierId[];
}

/** One Stripe.js mount. `publishableKey` is pk_test_ only. */
export interface EmbeddedMount {
  readonly publishableKey: string;
  readonly clientSecret: string;
}

export interface EmbeddedPlanPreview {
  readonly from: TierId;
  readonly to: TierId;
  readonly direction: "upgrade" | "downgrade";
  readonly chargeNowCents: number;
  readonly creditCents: number;
  readonly currency: string;
  readonly prorationDate: string;
}

/** `needs_action`: the bank asks for authentication. Nothing has changed until the webhook says so. */
export type EmbeddedStep = { readonly kind: "done" } | { readonly kind: "needs_action"; readonly mount: EmbeddedMount };

/**
 * Implemented as Server Actions in `src/app/control/account/billing/actions.ts`
 * with exactly these names.
 */
export interface EmbeddedBillingActions {
  readView(): Promise<EmbeddedResult<EmbeddedBillingView>>;
  /** `termsAccepted` is the owner's own tick on CustomerReady's Terms box; anything but true opens nothing. */
  startPayment(tier: string, termsAccepted: boolean): Promise<EmbeddedResult<EmbeddedMount>>;
  cancelPlan(): Promise<EmbeddedResult<{ readonly cancelAt: string; readonly undoable: boolean }>>;
  undoCancel(): Promise<EmbeddedResult<{ readonly nextChargeAt: string | null }>>;
  previewPlan(tier: string): Promise<EmbeddedResult<EmbeddedPlanPreview>>;
  changePlan(tier: string, prorationDate: string): Promise<EmbeddedResult<EmbeddedStep>>;
  startCardUpdate(): Promise<EmbeddedResult<EmbeddedMount>>;
  /** Server re-reads the SetupIntent and checks it belongs to this owner's customer before making the card the default. */
  finishCardUpdate(setupIntentId: string): Promise<EmbeddedResult<{ readonly settled: boolean }>>;
  /** Past due: the open invoice's own payment, confirmed in the browser (no server `/pay`, ADR-0025). */
  startPastDuePayment(): Promise<EmbeddedResult<EmbeddedMount>>;
}
