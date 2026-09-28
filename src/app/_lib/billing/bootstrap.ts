import { providers, setProviders, type Providers } from "@/lib/providers";
import { fakeBillingProvider, type BillingEvent, type FakeBillingProvider } from "@/lib/providers/billing";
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
 * Ensures `providers().billing` is configured (the Phase 1 fake when nothing
 * is registered) and registers this app's webhook handler with the billing
 * fake's single handler slot.
 *
 * It no longer touches `providers().email` (security review 2026-09-28, M2).
 * It used to fill that slot with the outbox fake whenever it was empty, and
 * every customer email read it, so on a deployment the claim link, the cancel
 * notice and the receipt were written to a file and reported as sent. Customer
 * mail now goes through `customerEmailSender` (`accounts/customer-email.ts`,
 * `transactionalEmailFromEnv`): the fake only in files mode, null by name in
 * postgres mode without SMTP.
 *
 * No app-wide provider bootstrap exists anywhere in this repository yet
 * (`sites/provider-bootstrap.ts` and `confirm/dev-bootstrap.ts` both say the
 * same thing in their own module comments), and `billing` is optional on
 * `Providers` specifically so call sites can add it without breaking every
 * `setProviders` call that predates it. Additive, never a replacement: if
 * nothing has run yet it establishes the fixture-replay baseline the site
 * route uses (`ensureModelsProvider`), and it fills `billing` only when it is
 * missing, so a real registration (or a test's) is never overridden.
 *
 * Idempotent: every account and checkout call site calls this first.
 */
let handlerRegistered = false;

export function ensureBillingProvider(): void {
  let current: Providers;
  try {
    current = providers();
  } catch {
    ensureModelsProvider();
    current = providers();
  }

  if (!current.billing) {
    current = { ...current, billing: fakeBillingProvider() };
    setProviders(current);
  }

  if (!handlerRegistered) {
    current.billing!.onEvent(deliverToHandler);
    handlerRegistered = true;
  }
}

/**
 * The prior name, kept for the billing webhook route (`src/app/api/billing/
 * webhook/route.ts`, outside this module's owner's paths this sprint). Same
 * function: billing only, email never filled.
 */
export const ensureBillingAndEmailProviders = ensureBillingProvider;

/** Casts the currently configured billing provider to its TEST-only surface
 * (`completeCheckout`, `cancelSubscription`, `failPayment`). Safe today
 * because the only provider this sprint ever registers is the fake
 * (`src/lib/providers/billing/stripe.ts` throws `not_configured` on every
 * method); a real Stripe adapter has no equivalent of these three, so a
 * caller reaching here after a live provider is wired needs a different,
 * real cancellation path, not this cast widened to cover it. */
export function currentFakeBilling(): FakeBillingProvider {
  ensureBillingProvider();
  return providers().billing as FakeBillingProvider;
}

/** Test-only: lets a test re-register the handler after resetting the
 * provider registry between cases. */
export function resetBillingBootstrapForTests(): void {
  handlerRegistered = false;
}
