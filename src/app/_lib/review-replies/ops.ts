import type { GbpStore } from "@/app/_lib/gbp/store";
import type { ReplyStatus } from "@/lib/reviews/reply-state";
import type { DraftSource } from "@/lib/reviews/drafter";
import { REVIEW_REPLIES_LIVE } from "./flag";
import type { ReviewRepliesStore } from "./store";
import { replyWiring } from "./wiring";

/**
 * Issue #69: the operator's read-only view of one tenant's review replies, on
 * the /ops tenant detail page. No control: the operator can't edit, approve,
 * skip or post a reply (only the owner can approve, ADR-0047).
 *
 * It shows our rows only: status, which drafter wrote it, whether the owner
 * changed it, the approval and post times, the `action_log` id, and our reply
 * text. It does not show the review or the reviewer's name, which are
 * Business Profile Content the operator has no need to read (INV-6).
 */

export interface OpsReplyRow {
  readonly reviewId: string;
  readonly status: ReplyStatus;
  readonly source: DraftSource;
  readonly ownerEdited: boolean;
  readonly text: string;
  readonly createdAt: string;
  readonly approvedAt: string | null;
  readonly publishedAt: string | null;
  readonly actionLogId: string | null;
}

export type OpsReplyView =
  | { readonly kind: "off" }
  | { readonly kind: "error" }
  | {
      readonly kind: "read";
      readonly consent: { readonly grantedAt: string; readonly grantedBy: string } | null;
      readonly counts: Readonly<Record<ReplyStatus, number>>;
      readonly rows: readonly OpsReplyRow[];
    };

export const OPS_REPLY_ROWS = 25;

export async function opsReplyView(
  slug: string,
  deps: { readonly enabled?: boolean; readonly gbpStore?: GbpStore; readonly replies?: ReviewRepliesStore } = {},
): Promise<OpsReplyView> {
  if (!(deps.enabled ?? REVIEW_REPLIES_LIVE)) return { kind: "off" };
  try {
    const w = deps.gbpStore && deps.replies ? null : replyWiring();
    const gbpStore = deps.gbpStore ?? w!.gbpStore;
    const replies = deps.replies ?? w!.replies;
    if (!gbpStore) return { kind: "read", consent: null, counts: { drafted: 0, approved: 0, published: 0, rejected: 0 }, rows: [] };
    const [grant, rows] = await Promise.all([gbpStore.activeGrant(slug, "reviews"), replies.list(slug)]);
    const counts: Record<ReplyStatus, number> = { drafted: 0, approved: 0, published: 0, rejected: 0 };
    for (const r of rows) counts[r.status] += 1;
    return {
      kind: "read",
      consent: grant ? { grantedAt: grant.grantedAt.toISOString(), grantedBy: grant.grantedBy } : null,
      counts,
      rows: [...rows]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, OPS_REPLY_ROWS)
        .map((r) => ({
          reviewId: r.reviewId,
          status: r.status,
          source: r.source,
          ownerEdited: r.ownerEdited,
          text: r.text,
          createdAt: r.createdAt,
          approvedAt: r.approvedAt,
          publishedAt: r.publishedAt,
          actionLogId: r.actionLogId,
        })),
    };
  } catch {
    return { kind: "error" };
  }
}
