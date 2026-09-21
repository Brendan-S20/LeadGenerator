import { z } from "zod";
import type { BillingEvent } from "@/lib/providers/billing";
import { isTierId } from "@/lib/providers/billing";

/**
 * Validates an untyped JSON body (the shape `/api/billing/webhook` receives)
 * into a `BillingEvent` (`src/lib/providers/billing/events.ts`). That module
 * has no zod schema of its own, plain TypeScript interfaces only, since
 * nothing before this route ever crossed an untyped boundary with one; this
 * is the boundary, so this is where the check belongs.
 */
const RawBillingEvent = z.object({
  type: z.enum(["checkout.completed", "subscription.canceled", "payment.failed"]),
  sessionId: z.string().min(1),
  tenantSlug: z.string().min(1),
  tier: z.string().refine(isTierId, "unknown tier"),
  occurredAt: z.string().datetime(),
  test: z.boolean(),
});

export function parseBillingEvent(body: unknown): BillingEvent {
  const raw = RawBillingEvent.parse(body);
  return { ...raw, tier: raw.tier as BillingEvent["tier"], occurredAt: new Date(raw.occurredAt) } as BillingEvent;
}
