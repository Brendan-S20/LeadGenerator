import { z } from "zod";
import type { BillingEvent } from "@/lib/providers/billing";
import { isTierId } from "@/lib/providers/billing";
import type { AppBillingEvent, InvoicePaidEvent } from "./webhook";

/**
 * Validates an untyped JSON body (the shape `/api/billing/webhook` receives)
 * into a `BillingEvent` (`src/lib/providers/billing/events.ts`), or the
 * app's `InvoicePaidEvent` (`./webhook.ts`, declared there until the
 * provider delivers it). That module has no zod schema of its own, plain
 * TypeScript interfaces only, since nothing before this route ever crossed an
 * untyped boundary with one; this is the boundary, so this is where the
 * check belongs.
 */
const RawBillingEvent = z.object({
  type: z.enum(["checkout.completed", "subscription.canceled", "payment.failed"]),
  sessionId: z.string().min(1),
  tenantSlug: z.string().min(1),
  tier: z.string().refine(isTierId, "unknown tier"),
  occurredAt: z.string().datetime(),
  test: z.boolean(),
});

const RawInvoicePaid = z
  .object({
    type: z.literal("invoice.paid"),
    sessionId: z.string().min(1),
    tenantSlug: z.string().min(1),
    invoiceId: z.string().min(1).max(200),
    amountPaidCents: z.number().int().nonnegative(),
    currency: z.string().regex(/^[a-z]{3}$/),
    tier: z.string().refine(isTierId, "unknown tier").nullable(),
    billingReason: z.enum(["subscription_create", "subscription_cycle", "other"]),
    occurredAt: z.string().datetime(),
    test: z.boolean(),
  })
  .strict();

export function parseBillingEvent(body: unknown): AppBillingEvent {
  if (typeof body === "object" && body !== null && (body as { type?: unknown }).type === "invoice.paid") {
    const raw = RawInvoicePaid.parse(body);
    return { ...raw, tier: raw.tier as InvoicePaidEvent["tier"], occurredAt: new Date(raw.occurredAt) };
  }
  const raw = RawBillingEvent.parse(body);
  return { ...raw, tier: raw.tier as BillingEvent["tier"], occurredAt: new Date(raw.occurredAt) } as BillingEvent;
}
