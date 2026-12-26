import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import type { IndexingTable } from "@/lib/providers/db/indexing";
import { indexingStore } from "./store";

/**
 * Taking an index approval off (`./approve.ts` has the rule). Its own file,
 * free of the billing provider, because the take-down store uses it and the
 * stock takedown reaches that (INV-29, SR4).
 */

export type IndexRevokeReason = "operator" | "takedown_request" | "operator_hold" | "owner_takedown_request" | "billing_unpublish" | "republish";
export type IndexRevokeOutcome = "revoked" | "not_approved" | "failed";

export async function revokeIndexing(slug: string, actor: string, reason: IndexRevokeReason, deps: { readonly store?: IndexingTable; readonly now?: () => Date } = {}): Promise<IndexRevokeOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const store = deps.store ?? indexingStore();
  try {
    if ((await store.state(slug)).approvedAt === null) return "not_approved";
    await store.revoke(slug, { actor, reason, at: now });
    await purgeTenantCache(slug);
    return "revoked";
  } catch {
    return "failed";
  }
}
