import { ownerPublishHold } from "@/app/_lib/publish/publish";
import { publishStore } from "@/app/_lib/publish/store";
import { PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";
import { approveIndexing, OWNER_ACTOR, type IndexApproveRefusal, type IndexingDeps } from "./approve";
import { indexingStore } from "./store";

/**
 * The owner's approval to be listed by search engines (issue #41, ADR-0055,
 * amendment of 2026-12-26). It is recorded in the same columns and ledger as
 * an operator's approval, with the actor `owner:<account id>`, by the two
 * places an owner approves pages on /account: "Confirm and publish", and the
 * box shown on a site that is already public and not listed.
 *
 * Off (`PUBLIC_SITES_INDEXABLE` false), nothing here records or shows
 * anything: the words the owner reads then do not mention listing, so that
 * confirmation is not an approval to be listed.
 *
 * An operator's own revoke stands until an operator approves again, which
 * lists nothing by itself: the owner then approves on /account. An open
 * take-down request refuses too. Every other revoke (a pause, a cancel,
 * a site that came back) is the owner's to approve again.
 */

export type OwnerListingOutcome = "listed" | "off" | "held" | IndexApproveRefusal;

export interface OwnerListingDeps extends IndexingDeps {
  readonly openTakedowns?: (slug: string) => Promise<number>;
}

export const ownerListingOn = (deps: Pick<OwnerListingDeps, "enabled"> = {}): boolean => deps.enabled ?? PUBLIC_SITES_INDEXABLE;

/** Whether ops took this site out of search, or a take-down request is open. Throws when a read fails. */
export async function ownerListingHeld(slug: string, deps: OwnerListingDeps = {}): Promise<boolean> {
  const last = (await (deps.store ?? indexingStore()).events(slug)).at(-1);
  if (last?.action === "revoke" && last.reason === "operator") return true;
  return (await ownerPublishHold(slug, { store: deps.publish ?? publishStore(), ...(deps.openTakedowns ? { openTakedowns: deps.openTakedowns } : {}) })) !== null;
}

/** Records the approval for a live, paid site whose served version the owner has reviewed. Never throws. */
export async function approveListingAsOwner(slug: string, accountId: string, deps: OwnerListingDeps = {}): Promise<OwnerListingOutcome> {
  if (!ownerListingOn(deps)) return "off";
  try {
    if (await ownerListingHeld(slug, deps)) return "held";
    const outcome = await approveIndexing(slug, `${OWNER_ACTOR}${accountId}`.slice(0, 128), deps);
    return outcome.ok ? "listed" : outcome.reason;
  } catch {
    return "unavailable";
  }
}
