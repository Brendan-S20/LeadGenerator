import { randomUUID } from "node:crypto";
import type { SocialPost } from "@/lib/social/post-state";
import { DEFAULT_POSTING_MODE_STATE, type PostingMode, type PostingModeActorKind, type PostingModeChange, type PostingModeState } from "@/lib/social/posting-mode";

/**
 * Storage for social posts (issue #180, migration 0065): the drafts and their
 * approvals, each business's posting mode with an audit row per switch, and
 * the publishing job on the 0001 `jobs` table (ADR-0006: type `social_post`,
 * `period` the post id, so a double fire can never queue a post twice).
 *
 * Service role only, as 0058: an owner's session never reads or writes these
 * rows; /account reads them through the server. Two implementations: the
 * in-memory one below, and the postgres adapter in social-posts-postgres.ts
 * (#213), which passes defineSocialIsolationSuite on scratch Postgres
 * (social-posts.pg.test.ts), wired in
 * src/app/_lib/social/posts-wiring.ts. In postgres,
 * setPostingMode and claimDue are 0065's functions (issue #216):
 * social_set_posting_mode and social_claim_due_posts.
 *
 * ADR-0062 N2. claimDue returns each job with its tenant's posting mode,
 * read at the claim (in postgres, under a lock on the settings row in the
 * claim's own transaction). The publisher uses it as an early refusal, then
 * reads the mode again right before the send, after the post is saved as
 * publishing (compliance ruling on PR #217): a batch runs for minutes, so
 * the claim's read alone is not enough.
 */

export const SOCIAL_POSTS_TABLE = "social_posts";
export const SOCIAL_POSTING_SETTINGS_TABLE = "social_posting_settings";
export const SOCIAL_POSTING_MODE_CHANGES_TABLE = "social_posting_mode_changes";
export const SOCIAL_POST_JOB_TYPE = "social_post";

/** A queued publish, shaped on 0001's `jobs`. */
export interface SocialPostJob {
  readonly id: string;
  readonly tenantSlug: string;
  /** `jobs.period`: the post id. */
  readonly postId: string;
  readonly runAfter: Date;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly status: "pending" | "running" | "done" | "failed" | "dead";
  readonly lastError: string | null;
}

/**
 * A job as `claimDue` leases it, with the tenant's posting mode read at the
 * claim (ADR-0062 N2). The publisher's first auto-approval gate uses this
 * mode; the re-check before the send reads it fresh.
 */
export interface ClaimedSocialPostJob extends SocialPostJob {
  readonly postingMode: PostingModeState;
}

export interface SocialPostsStore {
  /** Inserts a draft unless one exists for (tenant, channel, source, source id, version). Returns the stored row and whether it was new. */
  insertDraft(post: SocialPost): Promise<{ post: SocialPost; inserted: boolean }>;
  get(tenantSlug: string, postId: string): Promise<SocialPost | null>;
  /** Replaces the row. Refuses a row of another tenant. */
  save(post: SocialPost): Promise<void>;
  /** The tenant's posts, newest first. */
  list(tenantSlug: string): Promise<SocialPost[]>;
  /** Every tenant's posts still in `publishing` whose last change is before `before`: a run that died mid-send. */
  stuckPublishing(before: Date): Promise<SocialPost[]>;

  postingMode(tenantSlug: string): Promise<PostingModeState>;
  /** Writes the mode and its audit row in one step. Returns null, writing nothing, when the mode is already `mode`. */
  setPostingMode(tenantSlug: string, mode: PostingMode, by: { readonly id: string; readonly kind: PostingModeActorKind }, at: Date): Promise<PostingModeChange | null>;
  /** The tenant's switches, newest first. */
  modeChanges(tenantSlug: string): Promise<PostingModeChange[]>;

  /** The service keys already seen (`social_posting_settings.known_services`), or null before the first look. */
  knownServices(tenantSlug: string): Promise<string[] | null>;
  setKnownServices(tenantSlug: string, keys: readonly string[]): Promise<void>;

  /** Queues the post. A pending or running job is left alone; a finished one is reset to pending. */
  enqueue(tenantSlug: string, postId: string, runAfter: Date): Promise<SocialPostJob>;
  /**
   * Leases due jobs (FOR UPDATE SKIP LOCKED in postgres), oldest first, each
   * with its tenant's posting mode read in the same step (ADR-0062 N2).
   */
  claimDue(now: Date, limit: number): Promise<ClaimedSocialPostJob[]>;
  finishJob(jobId: string, outcome: { status: "done" | "failed" | "dead"; error?: string }): Promise<void>;
  /** Puts a leased job back for a later try. */
  retryJob(jobId: string, runAfter: Date, error: string): Promise<void>;
  jobs(tenantSlug: string): Promise<SocialPostJob[]>;
  /** Every tenant's jobs still `running` that were leased before `before`: a run that was cut off, or passed them over. */
  staleJobs(before: Date): Promise<SocialPostJob[]>;
  /**
   * Takes such a lease back, to `pending` or to `dead`. Only a job still
   * running and still leased before `before` moves, so two runs cannot both
   * release it, nor release one leased since. Answers whether it moved.
   */
  releaseJob(jobId: string, before: Date, status: "pending" | "dead"): Promise<boolean>;
}

export const SOCIAL_POST_MAX_ATTEMPTS = 5;

export function memorySocialPostsStore(): SocialPostsStore {
  const posts = new Map<string, SocialPost>();
  const modes = new Map<string, PostingModeState>();
  const changes: PostingModeChange[] = [];
  const jobs = new Map<string, SocialPostJob>();
  const known = new Map<string, string[]>();
  const leasedAt = new Map<string, Date>();
  const staleAt = (j: SocialPostJob, before: Date) => j.status === "running" && (leasedAt.get(j.id)?.getTime() ?? Infinity) < before.getTime();
  const keyOf = (p: Pick<SocialPost, "tenantSlug" | "channel" | "source" | "sourceId" | "sourceVersion">) => [p.tenantSlug, p.channel, p.source, p.sourceId, p.sourceVersion].join("\u0000");
  const copy = (p: SocialPost): SocialPost => ({ ...p });

  return {
    async insertDraft(post) {
      for (const p of posts.values()) if (keyOf(p) === keyOf(post)) return { post: copy(p), inserted: false };
      posts.set(post.id, copy(post));
      return { post: copy(post), inserted: true };
    },
    async get(slug, id) {
      const p = posts.get(id);
      return p && p.tenantSlug === slug ? copy(p) : null;
    },
    async save(post) {
      const prev = posts.get(post.id);
      if (!prev || prev.tenantSlug !== post.tenantSlug) throw new Error("social_posts: no such post for this tenant");
      posts.set(post.id, copy(post));
    },
    async list(slug) {
      return [...posts.values()].filter((p) => p.tenantSlug === slug).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(copy);
    },
    async stuckPublishing(before) {
      return [...posts.values()].filter((p) => p.status === "publishing" && p.updatedAt.getTime() < before.getTime()).map(copy);
    },
    async postingMode(slug) {
      return modes.get(slug) ?? DEFAULT_POSTING_MODE_STATE;
    },
    async setPostingMode(slug, mode, by, at) {
      // 0065's social_posting_mode_changes_auto_by_owner: only an owner turns auto-post on.
      if (mode === "auto" && by.kind !== "owner") throw new Error("social_posting_mode_changes: only the owner may turn auto-post on");
      const current = modes.get(slug) ?? DEFAULT_POSTING_MODE_STATE;
      if (current.mode === mode) return null;
      const change: PostingModeChange = { id: randomUUID(), tenantSlug: slug, fromMode: current.mode, toMode: mode, changedBy: by.id, changedByKind: by.kind, changedAt: at };
      changes.push(change);
      modes.set(slug, { mode, changeId: change.id, changedAt: at });
      return { ...change };
    },
    async modeChanges(slug) {
      return changes.filter((c) => c.tenantSlug === slug).reverse().map((c) => ({ ...c }));
    },
    async knownServices(slug) {
      const k = known.get(slug);
      return k ? [...k] : null;
    },
    async setKnownServices(slug, keys) {
      known.set(slug, [...new Set(keys)]);
    },
    async enqueue(slug, postId, runAfter) {
      const existing = [...jobs.values()].find((j) => j.tenantSlug === slug && j.postId === postId);
      if (existing && (existing.status === "pending" || existing.status === "running")) {
        if (existing.status === "pending") jobs.set(existing.id, { ...existing, runAfter });
        return { ...jobs.get(existing.id)! };
      }
      const job: SocialPostJob = { id: existing?.id ?? randomUUID(), tenantSlug: slug, postId, runAfter, attempts: 0, maxAttempts: SOCIAL_POST_MAX_ATTEMPTS, status: "pending", lastError: null };
      jobs.set(job.id, job);
      return { ...job };
    },
    async claimDue(now, limit) {
      const due = [...jobs.values()].filter((j) => j.status === "pending" && j.runAfter.getTime() <= now.getTime()).sort((a, b) => a.runAfter.getTime() - b.runAfter.getTime()).slice(0, limit);
      return due.map((j) => {
        const leased = { ...j, status: "running" as const, attempts: j.attempts + 1 };
        jobs.set(j.id, leased);
        leasedAt.set(j.id, now);
        // N2: the mode is read in the same step as the lease, not later by the publisher.
        return { ...leased, postingMode: { ...(modes.get(j.tenantSlug) ?? DEFAULT_POSTING_MODE_STATE) } };
      });
    },
    async finishJob(id, outcome) {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: outcome.status, lastError: outcome.error ?? null });
    },
    async retryJob(id, runAfter, error) {
      const j = jobs.get(id);
      if (j) jobs.set(id, { ...j, status: "pending", runAfter, lastError: error });
    },
    async jobs(slug) {
      return [...jobs.values()].filter((j) => j.tenantSlug === slug).map((j) => ({ ...j }));
    },
    async staleJobs(before) {
      return [...jobs.values()].filter((j) => staleAt(j, before)).map((j) => ({ ...j }));
    },
    async releaseJob(id, before, status) {
      const j = jobs.get(id);
      if (!j || !staleAt(j, before)) return false;
      jobs.set(id, { ...j, status, lastError: "stale" });
      return true;
    },
  };
}
