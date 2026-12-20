import type { GbpConnection, GbpStore } from "@/app/_lib/gbp/store";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import type { GbpProvider, TransactionalEmail } from "@/lib/providers/types";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { REVIEW_BATCH_BUDGET_MS, rotatedByDay } from "./batch-budget";
import { syncReviewsThenDraft, type DraftArgs } from "./after-sync";
import type { ReviewRepliesStore } from "./store";
import { defaultDraftTenantDeps, listDraftTenants } from "./tenants";
import { replyWiring } from "./wiring";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import { createHash } from "node:crypto";
import { gbpAnyOn, gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Issue #69: the batch that runs `syncReviewsThenDraft` (#363) for every
 * live connection of every listed tenant (`./tenants.ts`: Command, active or
 * past_due, no health pack). Scheduled daily by `/api/cron/review-drafts`;
 * both flags are false in code, so every run answers `off`.
 *
 * `GBP_ENABLED` first: while it is false the run answers `off` before it
 * lists a tenant, reads a connection, builds a Google adapter or drafts.
 * `enabled` is for tests only and falls back to the flag; no production file
 * may pass it. The drafting run keeps its own switch (`REVIEW_REPLIES_LIVE`).
 *
 * The digest of new drafts goes through the transactional email provider
 * (`email`), which is built only when the drafting switch
 * (`REVIEW_REPLIES_LIVE`) is on, and never otherwise. It still cannot send
 * today: the digest template refuses with `notice_unapproved` until
 * `REVIEW_REPLY_DIGEST_APPROVED` is true, and `sendReplyDigest` refuses
 * first with the feature flag off. A digest that is refused or fails never
 * loses the drafts (they are stored before it is tried) and never stops the
 * other tenants; it is counted as `digestsNotSent` and does not make the cron
 * answer 500. A digest that did not go is queued in the owner notice outbox
 * (`queueDigest`); the hourly drain (`/api/cron/owner-notices`) sends it once
 * `REVIEW_REPLY_DIGEST_APPROVED` is true. The owner finds the drafts in /account.
 * No drafter is passed, so drafts come from the template drafter, never a
 * model. Drafting writes nothing to Google. The body is counts only, never a
 * tenant, an id or a review.
 *
 * Time budget (`./batch-budget.ts`): no connection is started after it; the
 * ones left are counted as `deferred`, and the start moves on one each day.
 */

/** One tenant to draft for: its slug and the drafting run's arguments (from `business_facts`, INV-9). */
export interface BatchTenant {
  readonly tenantSlug: string;
  readonly args: DraftArgs;
}

export interface ReviewDraftBatchDeps {
  /** Tests only. Falls back to `GBP_ENABLED`. */
  readonly enabled?: boolean;
  /** Tests only. The drafting run's switch; falls back to `REVIEW_REPLIES_LIVE` inside `draftNewReplies`. */
  readonly draftsEnabled?: boolean;
  readonly store: () => GbpStore | null;
  readonly replies: () => ReviewRepliesStore;
  readonly tenants: () => Promise<readonly BatchTenant[]>;
  /** Built only after the flag check, and only when a live connection is found. */
  readonly gbp: () => GbpProvider;
  /**
   * The transactional email provider for the digest. Called at most once per
   * run, and only when drafting is switched on (`draftsEnabled`, else
   * `REVIEW_REPLIES_LIVE`). Null or a throw means no digest: drafts are kept.
   * Omit to draft without emailing.
   */
  readonly email?: () => TransactionalEmail | null;
  readonly now?: () => Date;
  /** Queues a digest that did not go, for the hourly drain to retry. Production: the owner notice outbox. */
  readonly queueDigest?: (slug: string, count: number, at: Date) => Promise<unknown>;
  /** Tests only. Elapsed time for the budget, in milliseconds. */
  readonly clock?: () => number;
}

export type ReviewDraftBatchOutcome =
  | { readonly status: "off" }
  | { readonly status: "no_store" }
  | { readonly status: "ran"; readonly connections: number; readonly synced: number; readonly drafted: number; readonly refused: number; readonly failed: number; readonly deferred: number; readonly digestsSent: number; readonly digestsNotSent: number };

/**
 * Production deps. `tenants` reads the subscription and business-facts
 * stores; the flag refuses before it is called. The digest sender is the
 * transactional provider, built lazily and only while drafting is on. No
 * poster, no model drafter.
 */
export function defaultReviewDraftBatchDeps(): ReviewDraftBatchDeps {
  return {
    store: () => appGbpStore(),
    replies: () => replyWiring().replies,
    tenants: () => listDraftTenants(defaultDraftTenantDeps()),
    gbp: () => liveManagerAdapters().gbp,
    email: () => transactionalEmailFromEnv(),
    queueDigest: (slug, count, at) =>
      enqueueNotice(appOutboxStore(), {
        tenantSlug: slug,
        // One digest per tenant and run time: a rerun at the same instant is the same digest.
        dedupeKey: createHash("sha256").update(`${slug}|${at.toISOString()}`).digest("hex").slice(0, 32),
        payload: { kind: "reply_digest", count },
        now: at,
      }),
  };
}

export async function runReviewDraftBatch(deps: ReviewDraftBatchDeps): Promise<ReviewDraftBatchOutcome> {
  if (!(deps.enabled ?? gbpAnyOn())) return { status: "off" };
  const store = deps.store();
  if (!store) return { status: "no_store" };
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const replies = deps.replies();
  let gbp: GbpProvider | null = null;
  let connections = 0;
  let synced = 0;
  let drafted = 0;
  let refused = 0;
  let failed = 0;
  let deferred = 0;
  let digestsSent = 0;
  let digestsNotSent = 0;
  const draftsOn = deps.draftsEnabled ?? REVIEW_REPLIES_LIVE;
  let email: TransactionalEmail | null | undefined;
  const emailOnce = (): TransactionalEmail | undefined => {
    if (!draftsOn || !deps.email) return undefined;
    if (email === undefined) {
      try {
        email = deps.email();
      } catch {
        email = null;
      }
    }
    return email ?? undefined;
  };
  const due: { connection: GbpConnection; args: DraftArgs }[] = [];
  for (const tenant of await deps.tenants()) {
    if (!(deps.enabled ?? gbpOn(tenant.tenantSlug))) continue;
    try {
      for (const connection of await store.connections(tenant.tenantSlug)) {
        if (!connection.revokedAt) due.push({ connection, args: tenant.args });
      }
    } catch {
      // One tenant's read failing never stops the rest.
      failed++;
    }
  }
  for (const { connection, args } of rotatedByDay(due, (d) => d.connection.id, deps.now?.() ?? new Date())) {
    connections++;
    if (clock() - started >= REVIEW_BATCH_BUDGET_MS) {
      deferred++;
      continue;
    }
    try {
      gbp ??= deps.gbp();
      const run = await syncReviewsThenDraft(connection, args, {
        sync: { enabled: deps.enabled, store, gbp, now: deps.now },
        drafts: { enabled: deps.draftsEnabled, replies, email: emailOnce(), now: deps.now, queueDigest: deps.queueDigest },
      });
      if (run.sync.status === "synced") synced++;
      if (run.drafts?.status === "drafted") {
        drafted += run.drafts.created.length;
        if (run.drafts.created.length > 0) {
          if (run.drafts.digest?.sent) digestsSent++;
          else digestsNotSent++;
        }
      } else refused++;
    } catch {
      failed++;
    }
  }
  return { status: "ran", connections, synced, drafted, refused, failed, deferred, digestsSent, digestsNotSent };
}
