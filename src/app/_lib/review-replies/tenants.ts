import { loadSubscription } from "@/app/_lib/billing/store";
import { defaultOwnerAccountAddress } from "@/app/_lib/leads/delivery";
import { loadReplyDraftTenantSlugs } from "@/app/_lib/ops/reply-draft-tenants";
import { loadProspect, loadProspectVertical, type ProspectRecord } from "@/app/_lib/sites/store";
import type { BatchTenant } from "./batch";
import { packRefusesReplies } from "./drafts";
import { replyPlanAllows } from "./owner";

/**
 * Issue #69: who the daily review-draft batch drafts for. The candidate slugs
 * come from an ops loader (ADR-0017 fence), and each is kept only when its plan passes `replyPlanAllows`
 * (Command, active or past_due) and its industry pack is not a health pack
 * (the owner screen's check). Foundation, Growth, canceled and unpaid plans
 * are not listed. Each row's drafting arguments come from that tenant's
 * confirmed business facts (`business_facts`, INV-9). A tenant with no
 * prospect record has no facts to draft from and is skipped.
 *
 * Existing stores only, no migration. Nothing here calls Google; the batch
 * calls this only after `GBP_ENABLED` is checked.
 */

export interface DraftTenantDeps {
  /** Candidate slugs. Production: the ops loader, already Command-only; the plan is checked again here. */
  readonly slugs: () => Promise<readonly string[]>;
  readonly subscription: (slug: string) => Promise<Parameters<typeof replyPlanAllows>[0]>;
  /** The owner's account address, where every owner notice goes. Never the claim form's. */
  readonly ownerAddress: (slug: string) => Promise<string | null>;
  readonly prospect: (slug: string) => Promise<Pick<ProspectRecord, "facts" | "vertical"> | null>;
  /** The tenant's industry pack id, as the owner screen reads it. */
  readonly packOf: (slug: string) => Promise<string | null>;
  readonly accountUrl: string;
}

const CONTROL_DOMAIN = process.env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app";

export function defaultDraftTenantDeps(): DraftTenantDeps {
  return {
    slugs: () => loadReplyDraftTenantSlugs(),
    subscription: (slug) => loadSubscription(slug),
    ownerAddress: (slug) => defaultOwnerAccountAddress(slug),
    prospect: (slug) => loadProspect(slug),
    packOf: (slug) => loadProspectVertical(slug),
    accountUrl: `https://${CONTROL_DOMAIN}/account`,
  };
}

export async function listDraftTenants(deps: DraftTenantDeps): Promise<BatchTenant[]> {
  const out: BatchTenant[] = [];
  for (const slug of await deps.slugs()) {
    const subscription = await deps.subscription(slug);
    if (!replyPlanAllows(subscription)) continue;
    if (packRefusesReplies(await deps.packOf(slug))) continue;
    const prospect = await deps.prospect(slug);
    if (!prospect) continue;
    out.push({
      tenantSlug: slug,
      args: {
        tier: subscription.tier,
        pack: prospect.vertical ?? null,
        businessName: prospect.facts.displayName,
        services: prospect.facts.services.map((s) => s.name),
        // With no address read, the digest is queued and the drain looks again.
        ownerEmail: await deps.ownerAddress(slug).catch(() => null),
        accountUrl: deps.accountUrl,
      },
    });
  }
  return out;
}
