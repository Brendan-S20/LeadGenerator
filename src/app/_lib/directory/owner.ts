import { DIRECTORY_LIVE } from "@/app/control/_components/launch-flags";
import { isPublicTenant } from "@/lib/domains/published";
import type { DirectoryListingRow, DirectoryStore } from "@/lib/providers/db/directory";
import { optInStatement } from "./copy";
import { listingVerdict, type ListingRefusal } from "./listing";
import { DIRECTORY_TRADES, isDirectoryTrade, tradeForVertical, type DirectoryTrade } from "./trades";

/**
 * Issue #125: the owner's opt-in and withdrawal from /account. The owner
 * chooses a trade and agrees to a fixed statement; the statement is stored
 * verbatim with who agreed and when (0045). Opting in is allowed on any
 * plan state; whether the listing shows is `listingVerdict`, read on every
 * request. Withdrawing takes the profile down on the next request.
 */

export type OwnerDirectoryView =
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly listing: DirectoryListingRow | null;
      readonly trades: readonly DirectoryTrade[];
      /** The trade the form preselects: the listing's, else one the vertical plainly names. */
      readonly selectedTrade: string | null;
      readonly statement: string;
      /** For an opted-in listing: shown now, or why not yet. */
      readonly status: { readonly listed: true } | { readonly listed: false; readonly why: ListingRefusal } | null;
    };

export interface OwnerDirectoryDeps {
  readonly store: DirectoryStore;
  readonly live?: boolean;
  readonly isPublic?: (slug: string) => Promise<boolean>;
  readonly now?: () => Date;
}

export async function ownerDirectoryView(
  slug: string,
  owner: { readonly businessName: string; readonly vertical: string | null },
  deps: OwnerDirectoryDeps,
): Promise<OwnerDirectoryView> {
  if (!(deps.live ?? DIRECTORY_LIVE)) return { kind: "hidden" };
  try {
    const listing = await deps.store.listingFor(slug);
    let status: Extract<OwnerDirectoryView, { kind: "ready" }>["status"] = null;
    if (listing && listing.withdrawnAt === null) {
      const candidate = await deps.store.candidate(slug);
      const isPublic = await (deps.isPublic ?? isPublicTenant)(slug).catch(() => false);
      status = candidate ? listingVerdict(candidate, isPublic) : { listed: false, why: "no_facts" };
    }
    return {
      kind: "ready",
      listing,
      trades: DIRECTORY_TRADES,
      selectedTrade: listing?.trade ?? tradeForVertical(owner.vertical),
      statement: optInStatement(owner.businessName),
      status,
    };
  } catch {
    return { kind: "error" };
  }
}

export type OwnerDirectoryOutcome = "listed" | "trade" | "withdrawn" | "agree" | "trade_invalid" | "off" | "failed";

export async function optInOwner(
  slug: string,
  input: { readonly trade: string; readonly agreed: boolean; readonly businessName: string; readonly by: string },
  deps: OwnerDirectoryDeps,
): Promise<OwnerDirectoryOutcome> {
  if (!(deps.live ?? DIRECTORY_LIVE)) return "off";
  if (!isDirectoryTrade(input.trade)) return "trade_invalid";
  try {
    const current = await deps.store.listingFor(slug);
    const optedIn = current !== null && current.withdrawnAt === null;
    // A new agreement needs the box; a trade change on a live opt-in does not.
    if (!optedIn && !input.agreed) return "agree";
    const publicNow = await (deps.isPublic ?? isPublicTenant)(slug).catch(() => false);
    await deps.store.optIn(slug, {
      trade: input.trade,
      statement: current && optedIn ? current.statement : optInStatement(input.businessName),
      by: input.by,
      at: (deps.now ?? (() => new Date()))(),
      publicNow,
    });
    return optedIn ? "trade" : "listed";
  } catch {
    return "failed";
  }
}

export async function withdrawOwner(slug: string, deps: OwnerDirectoryDeps): Promise<OwnerDirectoryOutcome> {
  // Withdrawing works even with the flag off: an owner can always take a listing down.
  try {
    await deps.store.withdraw(slug, { at: (deps.now ?? (() => new Date()))() });
    return "withdrawn";
  } catch {
    return "failed";
  }
}
