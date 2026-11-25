import { createHash } from "node:crypto";
import { join } from "node:path";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { assertTransition } from "@/app/_lib/billing/state";
import { loadSubscription, saveSubscription, SubscriptionConflictError, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { filesMagicLinkUseStore, postgresMagicLinkUseStore, type MagicLinkUseStore } from "./magic-link-use";
import { defaultAccountsRoot } from "./store";

/**
 * Sets a tenant's owner email, once, from the magic link. Security review
 * 2026-09-28, H1.
 *
 * The claim form used to write `ownerEmail` the moment anyone typed an
 * address, so the first stranger to submit locked the real owner out. Now
 * the form only mails a link, and the owner is written here, by
 * `/account/verify`, after the link's MAC, expiry and single use have passed:
 * the address is one whose inbox followed the link. The write is conditional
 * on the owner still being null.
 *
 * The condition is enforced with the insert-if-absent primitive both backends
 * have (`MagicLinkUseStore.consume`: O_EXCL files, the magic_link_uses
 * primary key), as a short lease: a claimant must insert BOTH the lease key
 * for the current five-minute bucket and the next one. Any two claimants
 * within five minutes of each other then share at least one key, so exactly
 * one proceeds to read-check-write; two further apart cannot race, because
 * the earlier one's write landed long before (a verify takes well under a
 * second). A claimant that dies holding a lease leaves the slug claimable
 * again within ten minutes, never wedged.
 *
 * The provider-level alternative is a single conditional UPDATE
 * (`... where owner_email is null`) on `subscriptions`; that method does not
 * exist on `Db` yet and belongs to integrations-engineer. When it lands this
 * lease becomes its fallback.
 */

const BACKEND = selectDataBackend();

export const OWNER_LEASE_BUCKET_SECONDS = 5 * 60;

export type ClaimOwnerResult =
  | { ok: true; record: SubscriptionRecord }
  | { ok: false; reason: "email_mismatch" | "claim_unavailable" };

export function defaultOwnerLeaseDir(): string {
  return join(defaultAccountsRoot().accountsRoot, "owner-leases");
}

export function ownerLeaseStoreFor(backend: DataBackend = BACKEND): MagicLinkUseStore | null {
  return backend === "files" ? filesMagicLinkUseStore(defaultOwnerLeaseDir()) : postgresMagicLinkUseStore();
}

function leaseHash(slug: string, bucket: number): string {
  return createHash("sha256").update(`owner-lease.v1:${slug}:${bucket}`, "utf8").digest("hex");
}

export async function claimOwnerIfUnowned(
  args: { slug: string; email: string; accountId: string },
  opts: { now?: Date; lease?: MagicLinkUseStore | null } = {},
): Promise<ClaimOwnerResult> {
  const current = await loadSubscription(args.slug);
  if (current.ownerEmail) {
    return current.ownerEmail === args.email ? { ok: true, record: current } : { ok: false, reason: "email_mismatch" };
  }

  const lease = opts.lease === undefined ? ownerLeaseStoreFor() : opts.lease;
  if (!lease) return { ok: false, reason: "claim_unavailable" };

  const now = opts.now ?? new Date();
  const bucketMs = OWNER_LEASE_BUCKET_SECONDS * 1000;
  const bucket = Math.floor(now.getTime() / bucketMs);
  const expires = new Date((bucket + 2) * bucketMs);
  const first = await lease.consume(leaseHash(args.slug, bucket), expires);
  const second = first ? await lease.consume(leaseHash(args.slug, bucket + 1), expires) : false;
  if (!first || !second) {
    // Someone else holds the lease. Their write may have landed already.
    const after = await loadSubscription(args.slug);
    if (after.ownerEmail === args.email) return { ok: true, record: after };
    return { ok: false, reason: after.ownerEmail ? "email_mismatch" : "claim_unavailable" };
  }

  // Under the lease: read again, and write only if the owner is still null.
  // Issue #298: the write is conditional on the record read here, so a webhook
  // that moved the plan in between is never overwritten with this stale copy:
  // on a conflict the record is read again and the claim decided again.
  for (let attempt = 1; ; attempt += 1) {
    const fresh = await loadSubscription(args.slug);
    if (fresh.ownerEmail) {
      return fresh.ownerEmail === args.email ? { ok: true, record: fresh } : { ok: false, reason: "email_mismatch" };
    }
    let next: SubscriptionRecord;
    if (fresh.state === "none") {
      assertTransition("none", "claimed");
      next = { ...fresh, state: "claimed", ownerEmail: args.email, accountId: args.accountId, claimedAt: now.toISOString() };
    } else {
      // A record past "none" with no owner is only possible by hand edit;
      // backfill rather than crash a sign-in, as the claim flow always did.
      next = { ...fresh, ownerEmail: args.email, accountId: args.accountId };
    }
    try {
      await saveSubscription(next, undefined, fresh);
      return { ok: true, record: next };
    } catch (err) {
      if (!(err instanceof SubscriptionConflictError) || attempt >= 5) throw err;
    }
  }
}
