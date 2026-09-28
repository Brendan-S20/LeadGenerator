import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckoutSessionResult } from "@/lib/providers";
import type { TierId } from "@/lib/providers/billing";

/**
 * Display-only cache for the checkout page: `CheckoutSessionResult`
 * (`src/lib/providers/types.ts`) carries `sessionId`, `redirectPath` and
 * `live`, so nothing about which tier a session is for comes back from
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
  /**
   * The session's own mode, recorded when the provider created it
   * (`checkoutSessionLive`): true live, false test, null unknown. Absent on a
   * context written before the flag existed, which reads as null. The page
   * renders neither version of a mode-worded line without it, and the
   * session cannot be submitted (docs/03 INV-28, sprint hh ruling).
   */
  live?: boolean | null;
  /**
   * The provider's hosted checkout page, for a session whose provider
   * returned a full URL rather than a path into this app. The Continue to
   * Payment button sends the buyer there. Display cache only, like the rest.
   */
  hostedUrl?: string;
}

/** The context's live flag, strictly: anything but a boolean is unknown. */
export function contextLive(ctx: CheckoutContext | null): boolean | null {
  return typeof ctx?.live === "boolean" ? ctx.live : null;
}

/**
 * The session's mode as its provider reported it on the result
 * (`CheckoutSessionResult.live`: Stripe's `livemode` on the session, false
 * for every session the fake opens), read as is. A result that arrives
 * without a boolean there is null, unknown, never guessed from the adapter.
 * Never the environment, the key or the host.
 */
export function checkoutSessionLive(result: CheckoutSessionResult): boolean | null {
  const reported: unknown = result.live;
  return typeof reported === "boolean" ? reported : null;
}

/** True for a provider's hosted checkout page: an absolute https URL (not a path into this app). */
export function isHostedCheckoutUrl(redirectPath: string): boolean {
  try {
    const url = new URL(redirectPath);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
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
