import { loadSubscription } from "@/app/_lib/billing/store";

/**
 * Whether a tenant is claimed: its subscription state is not `none` (ADR-0023
 * decision 5). The one check, used by the regenerate (its `claimed`
 * dependency, `src/app/_lib/ops/generation-write.ts`) and by a first
 * generation before it offers an owner photo source (docs/03 INV-14, "Ruling
 * 2026-09-28, a first generation places approved owner photos", GP2): owner
 * photos exist only for a claimed tenant, and the photos-up email needs an
 * account to tell.
 */
export async function tenantClaimed(slug: string): Promise<boolean> {
  return (await loadSubscription(slug)).state !== "none";
}
