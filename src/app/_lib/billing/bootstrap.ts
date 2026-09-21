import { providers, setProviders, type Providers } from "@/lib/providers";
import { fakeBillingProvider, type BillingEvent, type FakeBillingProvider } from "@/lib/providers/billing";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { ensureModelsProvider } from "@/app/_lib/sites/provider-bootstrap";
import { handleBillingEvent } from "./webhook";

/** Adapts `handleBillingEvent`'s `Promise<HandleBillingEventResult>` to the
 * `void | Promise<void>` shape `BillingEventHandler` requires. Kept as a
 * named function, not an inline arrow at the call site, so a test can assert
 * on it directly if `onEvent`'s single-slot behavior ever needs covering. */
async function deliverToHandler(event: BillingEvent): Promise<void> {
  await handleBillingEvent(event);
}

/**
 * Ensures `providers().billing` and `providers().email` are configured with
 * the Phase 1 fakes, and registers this app's webhook handler with the
 * billing fake's single handler slot.
 *
 * No app-wide provider bootstrap exists anywhere in this repository yet
 * (`sites/provider-bootstrap.ts` and `confirm/dev-bootstrap.ts` both say the
 * same thing in their own module comments), and `billing` is optional on
 * `Providers` specifically so this sprint's call sites can add it without
 * breaking every `setProviders` call that predates it. This module is
 * additive on top of whatever is already configured, never a replacement:
 * if nothing has run yet it establishes the same fixture-replay baseline the
 * site route uses (`ensureModelsProvider`), and either way it only fills in
 * `billing` and `email` when they are missing, using `??` so a real
 * registration (a future app-wide bootstrap, or a test) is never overridden.
 *
 * Idempotent: every claim, account and checkout call site calls this first,
 * the same shape as `ensureDevPlacesPortForConfirm`.
 */
let handlerRegistered = false;

export function ensureBillingAndEmailProviders(): void {
  let current: Providers;
  try {
    current = providers();
  } catch {
    ensureModelsProvider();
    current = providers();
  }

  if (!current.billing || !current.email) {
    current = {
      ...current,
      billing: current.billing ?? fakeBillingProvider(),
      email: current.email ?? fakeTransactionalEmailProvider(),
    };
    setProviders(current);
  }

  if (!handlerRegistered) {
    current.billing!.onEvent(deliverToHandler);
    handlerRegistered = true;
  }
}

/** Casts the currently configured billing provider to its TEST-only surface
 * (`completeCheckout`, `cancelSubscription`, `failPayment`). Safe today
 * because the only provider this sprint ever registers is the fake
 * (`src/lib/providers/billing/stripe.ts` throws `not_configured` on every
 * method); a real Stripe adapter has no equivalent of these three, so a
 * caller reaching here after a live provider is wired needs a different,
 * real cancellation path, not this cast widened to cover it. */
export function currentFakeBilling(): FakeBillingProvider {
  ensureBillingAndEmailProviders();
  return providers().billing as FakeBillingProvider;
}

/** Test-only: lets a test re-register the handler after resetting the
 * provider registry between cases. */
export function resetBillingBootstrapForTests(): void {
  handlerRegistered = false;
}
