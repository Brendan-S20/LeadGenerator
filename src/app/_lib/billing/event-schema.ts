import { z } from "zod";
import type { BillingEvent, InvoicePaidEvent } from "@/lib/providers/billing";
import { isTierId } from "@/lib/providers/billing";

/**
 * Validates an untyped JSON body (the shape `/api/billing/webhook` receives)
 * into a `BillingEvent` (`src/lib/providers/billing/events.ts`), the paid
 * invoice included. That module has no zod schema of its own, plain
 * TypeScript interfaces only, since nothing before this route ever crossed an
 * untyped boundary with one; this is the boundary, so this is where the
 * check belongs.
 */
const RawBillingEvent = z.object({
  type: z.enum(["checkout.completed", "subscription.canceled", "subscription.updated", "payment.failed"]),
  sessionId: z.string().min(1),
  tenantSlug: z.string().min(1),
  tier: z.string().refine(isTierId, "unknown tier"),
  occurredAt: z.string().datetime(),
  test: z.boolean(),
});

/**
 * A Stripe invoice id, the same rule the provider holds a receipt row to
 * (`receiptRowProblem` in `src/lib/providers/db/rules.ts`) and reads an
 * invoice.paid envelope by (`stripe-invoice.ts`). Held here too so an event
 * the store would refuse is refused at the boundary, as a 400, rather than
 * deep in the append.
 */
const INVOICE_ID = /^in_[A-Za-z0-9_]{1,200}$/;

const RawInvoicePaid = z
  .object({
    type: z.literal("invoice.paid"),
    sessionId: z.string().min(1),
    tenantSlug: z.string().min(1),
    invoiceId: z.string().regex(INVOICE_ID),
    amountPaidCents: z.number().int().nonnegative(),
    currency: z.string().regex(/^[a-z]{3}$/),
    tier: z.string().refine(isTierId, "unknown tier").nullable(),
    billingReason: z.enum(["subscription_create", "subscription_cycle", "other"]),
    occurredAt: z.string().datetime(),
    test: z.boolean(),
  })
  .strict();

export function parseBillingEvent(body: unknown): BillingEvent {
  if (typeof body === "object" && body !== null && (body as { type?: unknown }).type === "invoice.paid") {
    const raw = RawInvoicePaid.parse(body);
    return { ...raw, tier: raw.tier as InvoicePaidEvent["tier"], occurredAt: new Date(raw.occurredAt) };
  }
  const raw = RawBillingEvent.parse(body);
  return { ...raw, tier: raw.tier as BillingEvent["tier"], occurredAt: new Date(raw.occurredAt) } as BillingEvent;
}
