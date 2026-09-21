import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TierId } from "@/lib/providers/billing";

/**
 * Display-only cache for the fake-checkout page: `CheckoutSessionResult`
 * (`src/lib/providers/types.ts`) carries only `sessionId` and `redirectPath`,
 * so nothing about which tier a session is for comes back from
 * `createCheckoutSession`. This is not a second source of truth for
 * settlement: `completeCheckout(sessionId)` validates and settles entirely
 * inside the provider's own session map (`src/lib/providers/billing/fake.ts`).
 * If this cache is stale or missing, the checkout page falls back to generic
 * wording; it can never make an unpaid session look paid or vice versa.
 */

export interface StoreRoot {
  checkoutContextRoot: string;
}

export function defaultCheckoutContextRoot(): StoreRoot {
  return {
    checkoutContextRoot:
      process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR ?? join(process.cwd(), "data/subscriptions/checkout"),
  };
}

export interface CheckoutContext {
  sessionId: string;
  tenantSlug: string;
  tier: TierId;
  createdAt: string;
}

function file(sessionId: string, root: StoreRoot): string {
  return join(root.checkoutContextRoot, `${sessionId}.json`);
}

export function saveCheckoutContext(ctx: CheckoutContext, root: StoreRoot = defaultCheckoutContextRoot()): void {
  mkdirSync(root.checkoutContextRoot, { recursive: true });
  writeFileSync(file(ctx.sessionId, root), JSON.stringify(ctx, null, 2), "utf8");
}

export function loadCheckoutContext(
  sessionId: string,
  root: StoreRoot = defaultCheckoutContextRoot(),
): CheckoutContext | null {
  const f = file(sessionId, root);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8")) as CheckoutContext;
}
