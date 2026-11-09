import { isPublicTenant } from "@/lib/domains/published";
import type { DirectoryCandidate, DirectoryStore } from "@/lib/providers/db/directory";
import { isDirectoryTrade } from "./trades";

/**
 * Issue #125, ADR-0046: who the directory lists. One rule, read on every
 * request with nothing cached, so an opt-out or a plan change takes the
 * profile down on the next request (Product: within one business day; this
 * is immediate):
 *
 *   1. the owner opted in and has not withdrawn (`directory_listings`);
 *   2. the plan is `active`: past_due, canceled, claimed and no plan are all
 *      hidden. 0035 keeps a past_due site serving, so (3) alone would list it.
 *      The listing row is never changed by billing, so a plan that returns to
 *      active is listed again with no new opt-in;
 *   3. the site is public (`isPublicTenant`, the one SQL rule in
 *      resolve_published_tenant);
 *   4. the tenant has confirmed facts and a trade from the list.
 *
 * There is no tier allowlist: every plan is listed (Product, 2026-11-09).
 */

export type ListingRefusal = "withdrawn" | "plan_not_active" | "not_public" | "no_facts" | "unknown_trade";

export type ListingVerdict = { readonly listed: true } | { readonly listed: false; readonly why: ListingRefusal };

/** The plan states a listing serves in. Only active. */
export const LISTED_PLAN_STATES: readonly string[] = ["active"];

/** The pure rule, given whether the site is public. */
export function listingVerdict(candidate: DirectoryCandidate, isPublic: boolean): ListingVerdict {
  if (candidate.listing.withdrawnAt !== null) return { listed: false, why: "withdrawn" };
  if (candidate.subscriptionState === null || !LISTED_PLAN_STATES.includes(candidate.subscriptionState)) {
    return { listed: false, why: "plan_not_active" };
  }
  if (!isPublic) return { listed: false, why: "not_public" };
  if (candidate.facts === null) return { listed: false, why: "no_facts" };
  if (!isDirectoryTrade(candidate.listing.trade)) return { listed: false, why: "unknown_trade" };
  return { listed: true };
}

export interface ListingDeps {
  readonly store: DirectoryStore;
  /** Defaults to `isPublicTenant`. */
  readonly isPublic?: (slug: string) => Promise<boolean>;
}

async function publicOrFalse(isPublic: (slug: string) => Promise<boolean>, slug: string): Promise<boolean> {
  try {
    return await isPublic(slug);
  } catch {
    return false;
  }
}

/** Every listed tenant. Fails closed: a store error lists nobody. */
export async function listedCandidates(deps: ListingDeps): Promise<DirectoryCandidate[]> {
  const isPublic = deps.isPublic ?? ((slug: string) => isPublicTenant(slug));
  let candidates: DirectoryCandidate[];
  try {
    candidates = await deps.store.candidates();
  } catch {
    return [];
  }
  // The cheap checks first, so the public lookup runs only for rows that could list.
  const plausible = candidates.filter((c) => listingVerdict(c, true).listed);
  const checks = await Promise.all(plausible.map((c) => publicOrFalse(isPublic, c.listing.slug)));
  return plausible.filter((_, i) => checks[i]);
}

/** One listed tenant by slug, or null (the profile's 404). Fails closed. */
export async function listedCandidate(slug: string, deps: ListingDeps): Promise<DirectoryCandidate | null> {
  const isPublic = deps.isPublic ?? ((s: string) => isPublicTenant(s));
  let candidate: DirectoryCandidate | null;
  try {
    candidate = await deps.store.candidate(slug);
  } catch {
    return null;
  }
  if (!candidate || !listingVerdict(candidate, true).listed) return null;
  return (await publicOrFalse(isPublic, slug)) ? candidate : null;
}
