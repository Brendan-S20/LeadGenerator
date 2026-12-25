import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";
import { REVIEW_REPLY_POSTED_NOTICE_APPROVED } from "@/lib/providers/email/review-reply-posted";
import { REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED } from "@/lib/providers/email/review-reply-unconfirmed";
import { GBP_CHANGE_NOTICE_APPROVED } from "@/lib/providers/email/gbp-change-notice";
import type { NoticeKind, OutboxStore } from "./outbox";
import type { DrainDeps } from "./drain";
import { appDrainDeps, appOutboxStore } from "./wiring";

/**
 * INV-2: we write to an owner's Google profile only when we can tell them
 * within 48 hours. That needs the notice for that kind of write to be approved
 * to send (a held notice is never overdue, so nothing else would catch it) and
 * the outbox to answer, and this owner to be reachable: a sender, an address
 * and a business name. Fails closed: anything unreadable is "not ready".
 */

export function noticeApproved(kind: NoticeKind): boolean {
  return { gbp_change: GBP_CHANGE_NOTICE_APPROVED, reply_digest: REVIEW_REPLY_DIGEST_APPROVED, reply_posted: REVIEW_REPLY_POSTED_NOTICE_APPROVED, reply_unconfirmed: REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED }[kind];
}

/** What the drain needs to send to one owner: without all three the notice waits unsent. */
export type NoticeParts = (store: OutboxStore) => Pick<DrainDeps, "sender" | "ownerAddress" | "businessName">;

export async function noticeReady(
  kind: NoticeKind,
  tenantSlug: string,
  store: () => OutboxStore | null = appOutboxStore,
  approved: (k: NoticeKind) => boolean = noticeApproved,
  parts: NoticeParts = appDrainDeps,
): Promise<boolean> {
  if (!approved(kind)) return false;
  try {
    const outbox = store();
    if (!outbox) return false;
    await outbox.countUnsent([kind]);
    const { sender, ownerAddress, businessName } = parts(outbox);
    if (!sender()) return false;
    return Boolean(await ownerAddress(tenantSlug)) && Boolean(await businessName(tenantSlug));
  } catch {
    return false;
  }
}

/**
 * INV-2 for social posts, Google, Facebook and Instagram alike (the posting
 * consent promises a notice on every channel): there is no 48-hour notice for a
 * post yet, approved or not, so no post may go out. The change that adds the
 * notice replaces this; no flag alone opens it.
 */
export async function socialPostNoticeReady(tenantSlug: string): Promise<boolean> {
  void tenantSlug;
  return false;
}
