import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";
import { REVIEW_REPLY_POSTED_NOTICE_APPROVED } from "@/lib/providers/email/review-reply-posted";
import { REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED } from "@/lib/providers/email/review-reply-unconfirmed";
import { GBP_CHANGE_NOTICE_APPROVED } from "@/lib/providers/email/gbp-change-notice";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import { watchedReplyToOf, type EmailMessage } from "@/lib/providers/email/templates";
import type { ProfileChange } from "@/lib/providers/gbp";
import type { TransactionalEmail } from "@/lib/providers/types";
import { renderChangeNotice } from "@/app/_lib/gbp/change-notice";
import { digestMessage, renderPostedNotice, renderUnconfirmedNotice } from "@/app/_lib/review-replies/email";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { NOTICE_KINDS, NOTICE_MAX_ATTEMPTS, type NoticeKind, type OutboxRow, type OutboxStore } from "./outbox";

/**
 * Sends the notices in the outbox (issues #64 and #69), retrying on every run
 * until each goes out: the durable half of the 48-hour promise.
 *
 * THE GATES. Each kind has its own approval constant, all false in code:
 * `GBP_CHANGE_NOTICE_APPROVED`, `REVIEW_REPLY_DIGEST_APPROVED`,
 * `REVIEW_REPLY_POSTED_NOTICE_APPROVED`,
 * `REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED`. A kind whose constant is false is
 * HELD: its rows are left exactly as they are (no attempt is counted, no
 * address is read, no message is built, the sender is never asked for). The
 * batch is read from approved kinds only, so held rows never crowd them out;
 * `held` is a separate count. The
 * transactional provider refuses the same sends again with `notice_unapproved`
 * as a second lock. `approved` is a dep for tests only.
 *
 * After a send, the matching `action_log` row is stamped `notified_at`, so the
 * 36-hour alert does not flag an owner who was told (`stamp.ts`).
 *
 * `reply_unconfirmed` never goes out late: past its `due_by` the row is closed
 * unsent, so rows held while its constant was false are not sent in a burst.
 * It is also closed when the reply has since been confirmed or recorded, or
 * turns out never to have been sent.
 *
 * It reads no review and calls no Google API. Counts only come back, never a
 * tenant, an address or a value.
 */

export interface DrainDeps {
  readonly store: OutboxStore;
  /** Tests only. Falls back to the four constants. */
  readonly approved?: Readonly<Record<NoticeKind, boolean>>;
  /** Built at most once, and only when a row is actually going to be sent. */
  readonly sender: () => TransactionalEmail | null;
  readonly ownerAddress: (slug: string) => Promise<string | null>;
  readonly businessName: (slug: string) => Promise<string | null>;
  readonly accountUrl: () => string;
  /**
   * Drafts waiting for this owner now. Without it no digest is sent: its queued count may be stale.
   * "no_type" keeps the digest queued, within the same attempt cap as any other unsent notice.
   */
  readonly waitingDrafts?: (slug: string) => Promise<number | "no_type">;
  /**
   * Whether the send behind a `reply_unconfirmed` row is still on record and
   * unconfirmed. Without it none is sent.
   */
  readonly stillUnconfirmed?: (slug: string, dedupeKey: string) => Promise<boolean>;
  readonly now: () => Date;
  readonly log: (line: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Marks the write this notice reports as notified in `action_log`. Absent when there is no Business Profile store. */
  readonly stampNotified?: (row: OutboxRow, at: Date) => Promise<void>;
  /** Rows per run. Default 200. */
  readonly limit?: number;
}

export interface DrainResult {
  readonly status: "ran";
  readonly sent: number;
  /** Rows left alone because their kind is not approved to send. */
  readonly held: number;
  /** Rows tried and not sent; they stay queued unless given up. */
  readonly failed: number;
  readonly gaveUp: number;
  /** Unsent rows of an approved kind past their 48 hours. Held rows are never counted. A non-zero count is an ops alert. */
  readonly overdue: number;
}

function approvedOf(deps: DrainDeps): Readonly<Record<NoticeKind, boolean>> {
  return deps.approved ?? { gbp_change: GBP_CHANGE_NOTICE_APPROVED, reply_digest: REVIEW_REPLY_DIGEST_APPROVED, reply_posted: REVIEW_REPLY_POSTED_NOTICE_APPROVED, reply_unconfirmed: REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED };
}

class Unsendable extends Error {}

async function messageFor(row: OutboxRow, to: string, businessName: string, deps: DrainDeps): Promise<EmailMessage> {
  const p = row.payload;
  const accountUrl = deps.accountUrl();
  switch (p.kind) {
    case "gbp_change": {
      const { subject, text } = renderChangeNotice({ businessName, changes: p.changes as unknown as readonly ProfileChange[], changedAt: new Date(p.changedAt), accountUrl, now: deps.now() });
      return { to, replyTo: supportReplyToOf(), template: "gbp_profile_changed", data: { subject, text } };
    }
    case "reply_digest": {
      const replyTo = watchedReplyToOf(deps.env ?? process.env);
      if (replyTo === null) throw new Unsendable("no_reply_to");
      return digestMessage({ businessName, count: p.count, accountUrl: `${accountUrl}`, to, replyTo, tenantSlug: row.tenantSlug });
    }
    case "reply_posted": {
      const { subject, text } = renderPostedNotice({ businessName, postedAt: new Date(p.postedAt), accountUrl, now: deps.now() });
      return { to, replyTo: supportReplyToOf(), template: "review_reply_posted", data: { subject, text } };
    }
    case "reply_unconfirmed": {
      const { subject, text } = renderUnconfirmedNotice({ businessName, sentAt: new Date(p.sentAt), now: deps.now() });
      return { to, replyTo: supportReplyToOf(), template: "review_reply_unconfirmed", data: { subject, text } };
    }
  }
}

export async function drainOwnerNotices(deps: DrainDeps): Promise<DrainResult> {
  const approved = approvedOf(deps);
  const now = deps.now();
  let sent = 0;
  const held = await deps.store.countUnsent(NOTICE_KINDS.filter((k) => !approved[k]));
  let failed = 0;
  let gaveUp = 0;
  let overdue = 0;
  let sender: TransactionalEmail | null | undefined;
  /** Tenants sent a digest in this run: its count covers their other queued ones. */
  const digested = new Set<string>();
  const close = (id: string, why: string) => deps.store.markFailed(id, deps.now(), why, true).catch(() => undefined);
  // Held kinds are not read at all: waiting on an approval is not a missed promise, so they are never overdue.
  for (const queued of await deps.store.pending(deps.limit ?? 200, NOTICE_KINDS.filter((k) => approved[k]))) {
    let row = queued;
    const late = row.dueBy.getTime() < now.getTime() ? 1 : 0;
    overdue += late;
    if (isSampleSlug(row.tenantSlug)) {
      // A sample is never emailed (SG1); retrying cannot change that, so the row is closed.
      gaveUp++;
      await close(row.id, "sample");
      continue;
    }
    if (row.payload.kind === "reply_digest" && digested.has(row.tenantSlug)) {
      overdue -= late;
      await close(row.id, "covered");
      continue;
    }
    if (row.payload.kind === "reply_unconfirmed" && late) {
      gaveUp++;
      deps.log(`[notices] ${row.kind} not sent for ${row.tenantSlug} (expired)`);
      await close(row.id, "expired");
      continue;
    }
    try {
      if (row.payload.kind === "reply_unconfirmed") {
        if (!deps.stillUnconfirmed) throw new Unsendable("no_attempts");
        if (!(await deps.stillUnconfirmed(row.tenantSlug, row.dedupeKey))) {
          await close(row.id, "settled");
          continue;
        }
      }
      if (row.payload.kind === "reply_digest") {
        if (!deps.waitingDrafts) throw new Unsendable("no_count");
        const count = await deps.waitingDrafts(row.tenantSlug);
        if (count === "no_type") throw new Unsendable("no_type");
        if (count < 1) {
          overdue -= late;
          await close(row.id, "nothing_waiting");
          continue;
        }
        row = { ...row, payload: { kind: "reply_digest", count } };
      }
      const [to, businessName] = await Promise.all([deps.ownerAddress(row.tenantSlug), deps.businessName(row.tenantSlug)]);
      if (!to) throw new Unsendable("no_owner_address");
      if (!businessName) throw new Unsendable("no_business_name");
      const message = await messageFor(row, to, businessName, deps);
      if (sender === undefined) sender = deps.sender();
      if (!sender) throw new Unsendable("no_sender");
      refuseSampleTenant(row.tenantSlug, "transactional_email");
      await sender.send(message);
      sent++;
      if (row.payload.kind === "reply_digest") digested.add(row.tenantSlug);
      try {
        await deps.stampNotified?.(row, deps.now());
      } catch {
        // The 36-hour alert then flags this write and a person checks it; better than hiding one.
        deps.log(`[notices] ${row.kind} sent for ${row.tenantSlug} but action_log not stamped`);
      }
      try {
        await deps.store.markSent(row.id, deps.now());
      } catch {
        // Sent but not recorded: the next run may send it again. Better twice than never.
        deps.log(`[notices] ${row.kind} sent for ${row.tenantSlug} but not marked`);
      }
    } catch (error) {
      failed++;
      const why = error instanceof Unsendable ? error.message : error instanceof Error && "kind" in error ? String((error as { kind: unknown }).kind) : "error";
      const giveUp = row.attempts + 1 >= NOTICE_MAX_ATTEMPTS;
      if (giveUp) gaveUp++;
      deps.log(`[notices] ${row.kind} not sent for ${row.tenantSlug} (${why})${giveUp ? ", given up" : ""}`);
      await deps.store.markFailed(row.id, deps.now(), why, giveUp).catch(() => undefined);
    }
  }
  return { status: "ran", sent, held, failed, gaveUp, overdue };
}
