"use server";

import { headers } from "next/headers";
import { stripeBillingProvider, embeddedStripe } from "@/lib/providers/billing";
import { accountReturnUrl } from "@/app/_lib/accounts/card-update";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { originFromHeaders } from "@/app/_lib/origin";
import { loadSubscription } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { checkoutPreflight } from "@/app/_lib/billing/embedded/checkout-preflight";
import { createEmbeddedService } from "@/app/_lib/billing/embedded/service";
import type { EmbeddedBillingView, EmbeddedMount, EmbeddedPlanPreview, EmbeddedResult, EmbeddedStep } from "@/app/_lib/billing/embedded/contract";

/**
 * Embedded billing Server Actions (ADR-0067), exactly the names in
 * `src/app/_lib/billing/embedded/contract.ts`. Thin: the logic and every
 * check live in `createEmbeddedService`, which is tested without Next.
 * Gate off (the default): each returns `{ ok: false, reason: "not_enabled" }`
 * and calls nothing. The environment is read per call, never at import.
 */
function service() {
  const env = process.env;
  return createEmbeddedService({
    env,
    session: async () => {
      const s = await currentSession();
      return s ? { slug: s.slug, email: s.email } : null;
    },
    refuseSample: (slug) => refuseSampleTenant(slug, "checkout"),
    preflight: checkoutPreflight,
    loadRecord: (slug) => loadSubscription(slug),
    provider: stripeBillingProvider({ env }),
    stripe: embeddedStripe({ env }),
    returnUrl: async () => accountReturnUrl(originFromHeaders(await headers())),
  });
}

export async function readView(): Promise<EmbeddedResult<EmbeddedBillingView>> {
  return service().readView();
}
export async function startPayment(tier: string, termsAccepted?: boolean): Promise<EmbeddedResult<EmbeddedMount>> {
  return service().startPayment(String(tier), termsAccepted === true);
}
export async function cancelPlan(): Promise<EmbeddedResult<{ readonly cancelAt: string }>> {
  return service().cancelPlan();
}
export async function undoCancel(): Promise<EmbeddedResult<{ readonly nextChargeAt: string | null }>> {
  return service().undoCancel();
}
export async function previewPlan(tier: string): Promise<EmbeddedResult<EmbeddedPlanPreview>> {
  return service().previewPlan(String(tier));
}
export async function changePlan(tier: string, prorationDate: string): Promise<EmbeddedResult<EmbeddedStep>> {
  return service().changePlan(String(tier), String(prorationDate));
}
export async function startCardUpdate(): Promise<EmbeddedResult<EmbeddedMount>> {
  return service().startCardUpdate();
}
export async function finishCardUpdate(setupIntentId: string): Promise<EmbeddedResult<{ readonly settled: boolean }>> {
  return service().finishCardUpdate(String(setupIntentId));
}
export async function startPastDuePayment(): Promise<EmbeddedResult<EmbeddedMount>> {
  return service().startPastDuePayment();
}
