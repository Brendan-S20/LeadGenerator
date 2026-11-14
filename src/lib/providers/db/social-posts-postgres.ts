import { randomUUID } from "node:crypto";
import { z } from "zod";
import { POST_FAILURES, POST_SOURCES, POST_STATUSES, type SocialPost } from "@/lib/social/post-state";
import { SOCIAL_CHANNELS } from "@/lib/social/post-rules";
import { DEFAULT_POSTING_MODE_STATE, POSTING_MODES, type PostingModeChange, type PostingModeState } from "@/lib/social/posting-mode";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";
import {
  SOCIAL_POSTING_MODE_CHANGES_TABLE,
  SOCIAL_POSTING_SETTINGS_TABLE,
  SOCIAL_POSTS_TABLE,
  SOCIAL_POST_JOB_TYPE,
  SOCIAL_POST_MAX_ATTEMPTS,
  type SocialPostJob,
  type SocialPostsStore,
} from "./social-posts";

/**
 * `SocialPostsStore` over migration 0065 (issue #180, #213) and 0001's `jobs`
 * table. Service role only: 0065 leaves no grant to anon or authenticated and
 * adds no RLS policy, so this adapter is the only reader, and every
 * tenant-scoped query is filtered by the tenant id resolved from the slug
 * (ADR-0017). An id that belongs to another tenant reads as not found.
 *
 * NOT WIRED. 0065 is unapplied, and `src/app/_lib/social/posts-wiring.ts`
 * still returns null in postgres mode. Today the only caller is
 * `social-posts.pg.test.ts`, which runs `defineSocialIsolationSuite` over
 * this adapter on scratch Postgres.
 *
 * WHAT IS NOT ONE STEP. 0065 adds no RPC, and this adapter speaks PostgREST,
 * so it cannot open a transaction or take a row lock. Three paths are
 * therefore weaker than the interface's wording, and they stay open until an
 * RPC is added to the migration (which needs a new compliance review):
 *
 *   setPostingMode  inserts the audit row, then moves the setting with a
 *                   compare and swap on the mode and switch it read. A
 *                   concurrent switch, or a failure between the two
 *                   statements, leaves an audit row whose switch never took
 *                   effect (mode switches cannot be deleted), and the call
 *                   throws. The setting itself never moves without its row.
 *   claimDue        leases each job with a compare and swap on (status,
 *                   attempts), not FOR UPDATE SKIP LOCKED. No job is leased
 *                   twice, but a contended run may lease fewer than `limit`.
 *   ADR-0062 N2     the publisher must read the posting mode under the same
 *                   lock as the claim. Nothing here does that.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const NullableTimestamp = Timestamp.nullable();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: string) => UUID.test(v);
const IdRow = z.object({ id: z.string() });
const TenantRow = z.object({ tenant_id: z.string() });
const TenantSlug = z.object({ slug: z.string() });

const PostRaw = z.object({
  id: z.string(),
  channel: z.enum(SOCIAL_CHANNELS),
  source: z.enum(POST_SOURCES),
  source_id: z.string(),
  source_version: z.string(),
  status: z.enum(POST_STATUSES),
  text: z.string(),
  photo_media_id: z.string().nullable(),
  link_url: z.string().nullable(),
  owner_edited: z.boolean(),
  scheduled_for: NullableTimestamp,
  approval_kind: z.enum(["owner", "auto"]).nullable(),
  approved_by: z.string().nullable(),
  approved_at: NullableTimestamp,
  approved_hash: z.string().nullable(),
  attempts: z.number().int(),
  failure: z.enum(POST_FAILURES).nullable(),
  failed_at: NullableTimestamp,
  external_id: z.string().nullable(),
  external_url: z.string().nullable(),
  action_log_id: z.string().nullable(),
  publish_key: z.string().nullable(),
  send_started_at: NullableTimestamp,
  published_at: NullableTimestamp,
  skipped_at: NullableTimestamp,
  created_at: Timestamp,
  updated_at: Timestamp,
});
const POST_COLS =
  "id, channel, source, source_id, source_version, status, text, photo_media_id, link_url, owner_edited, scheduled_for, approval_kind, approved_by, approved_at, approved_hash, attempts, failure, failed_at, external_id, external_url, action_log_id, publish_key, send_started_at, published_at, skipped_at, created_at, updated_at";

const SettingsRaw = z.object({ mode: z.enum(POSTING_MODES), mode_change_id: z.string().nullable(), known_services: z.array(z.string()).nullable() });
const ChangeRaw = z.object({
  id: z.string(),
  from_mode: z.enum(POSTING_MODES),
  to_mode: z.enum(POSTING_MODES),
  changed_by: z.string(),
  changed_by_kind: z.enum(["owner", "operator"]),
  changed_at: Timestamp,
});
const CHANGE_COLS = "id, from_mode, to_mode, changed_by, changed_by_kind, changed_at";

// jobs.id is bigserial: PostgREST sends it as a JSON number.
const JobId = z.union([z.number().int(), z.string()]).transform(String);
const JobRaw = z.object({
  id: JobId,
  period: z.string(),
  run_after: Timestamp,
  attempts: z.number().int(),
  max_attempts: z.number().int(),
  status: z.enum(["pending", "running", "done", "failed", "dead"]),
  last_error: z.string().nullable(),
});
const JOB_COLS = "id, period, run_after, attempts, max_attempts, status, last_error";

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export interface PostgresSocialPostsOptions extends DbClientOptions {
  readonly client?: DbClient;
}

const date = (s: string) => new Date(s);
const dateOrNull = (s: string | null) => (s === null ? null : new Date(s));
const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d === null ? null : d.toISOString());

function toPost(slug: string, r: z.infer<typeof PostRaw>): SocialPost {
  return {
    id: r.id,
    tenantSlug: slug,
    channel: r.channel,
    source: r.source,
    sourceId: r.source_id,
    sourceVersion: r.source_version,
    status: r.status,
    text: r.text,
    photoMediaId: r.photo_media_id,
    linkUrl: r.link_url,
    ownerEdited: r.owner_edited,
    scheduledFor: dateOrNull(r.scheduled_for),
    approvalKind: r.approval_kind,
    approvedBy: r.approved_by,
    approvedAt: dateOrNull(r.approved_at),
    approvedHash: r.approved_hash,
    attempts: r.attempts,
    failure: r.failure,
    failedAt: dateOrNull(r.failed_at),
    externalId: r.external_id,
    externalUrl: r.external_url,
    actionLogId: r.action_log_id,
    publishKey: r.publish_key,
    sendStartedAt: dateOrNull(r.send_started_at),
    publishedAt: dateOrNull(r.published_at),
    skippedAt: dateOrNull(r.skipped_at),
    createdAt: date(r.created_at),
    updatedAt: date(r.updated_at),
  };
}

/** Every column `save` replaces: all but the id, the tenant and the creation time. */
function mutableColumns(p: SocialPost) {
  return {
    channel: p.channel,
    source: p.source,
    source_id: p.sourceId,
    source_version: p.sourceVersion,
    status: p.status,
    text: p.text,
    photo_media_id: p.photoMediaId,
    link_url: p.linkUrl,
    owner_edited: p.ownerEdited,
    scheduled_for: isoOrNull(p.scheduledFor),
    approval_kind: p.approvalKind,
    approved_by: p.approvedBy,
    approved_at: isoOrNull(p.approvedAt),
    approved_hash: p.approvedHash,
    attempts: p.attempts,
    failure: p.failure,
    failed_at: isoOrNull(p.failedAt),
    external_id: p.externalId,
    external_url: p.externalUrl,
    action_log_id: p.actionLogId,
    publish_key: p.publishKey,
    send_started_at: isoOrNull(p.sendStartedAt),
    published_at: isoOrNull(p.publishedAt),
    skipped_at: isoOrNull(p.skippedAt),
    updated_at: iso(p.updatedAt),
  };
}

function toJob(slug: string, r: z.infer<typeof JobRaw>): SocialPostJob {
  return { id: r.id, tenantSlug: slug, postId: r.period, runAfter: date(r.run_after), attempts: r.attempts, maxAttempts: r.max_attempts, status: r.status, lastError: r.last_error };
}

export function postgresSocialPostsStore(options: PostgresSocialPostsOptions = {}): SocialPostsStore {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${parsed.error.issues[0]?.path.join(".") || "(root)"}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string | null> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    return data === null || data === undefined ? null : parse(op, IdRow, data).id;
  }

  async function mustTenant(op: string, slug: string): Promise<string> {
    const id = await tenantId(op, slug);
    if (id === null) throw new DbError("not_found", op, {}, "no such tenant");
    return id;
  }

  async function settings(op: string, tenant: string): Promise<z.infer<typeof SettingsRaw> | null> {
    const { data } = await exec(op, client.from(SOCIAL_POSTING_SETTINGS_TABLE).select("mode, mode_change_id, known_services").eq("tenant_id", tenant).maybeSingle());
    return data === null || data === undefined ? null : parse(op, SettingsRaw, data);
  }

  async function modeState(op: string, tenant: string): Promise<PostingModeState> {
    const row = await settings(op, tenant);
    if (row === null) return DEFAULT_POSTING_MODE_STATE;
    if (row.mode_change_id === null) return { mode: row.mode, changeId: null, changedAt: null };
    const { data } = await exec(op, client.from(SOCIAL_POSTING_MODE_CHANGES_TABLE).select("changed_at").eq("tenant_id", tenant).eq("id", row.mode_change_id).single());
    return { mode: row.mode, changeId: row.mode_change_id, changedAt: date(parse(op, z.object({ changed_at: Timestamp }), data).changed_at) };
  }

  async function postById(op: string, tenant: string, slug: string, id: string): Promise<SocialPost | null> {
    if (!isUuid(id)) return null;
    const { data } = await exec(op, client.from(SOCIAL_POSTS_TABLE).select(POST_COLS).eq("tenant_id", tenant).eq("id", id).maybeSingle());
    return data === null || data === undefined ? null : toPost(slug, parse(op, PostRaw, data));
  }

  async function jobRow(op: string, tenant: string, postId: string): Promise<z.infer<typeof JobRaw> | null> {
    const { data } = await exec(
      op,
      client.from("jobs").select(JOB_COLS).eq("tenant_id", tenant).eq("type", SOCIAL_POST_JOB_TYPE).eq("period", postId).maybeSingle(),
    );
    return data === null || data === undefined ? null : parse(op, JobRaw, data);
  }

  return {
    async insertDraft(post) {
      const op = "socialPosts.insertDraft";
      const tenant = await mustTenant(op, post.tenantSlug);
      // ON CONFLICT DO NOTHING on 0065's social_posts_once: a second draft for the same key returns the first.
      const { data } = await exec(
        op,
        client
          .from(SOCIAL_POSTS_TABLE)
          .upsert({ id: post.id, tenant_id: tenant, created_at: iso(post.createdAt), ...mutableColumns(post) }, { onConflict: "tenant_id,channel,source,source_id,source_version", ignoreDuplicates: true })
          .select(POST_COLS),
      );
      const inserted = parse(op, z.array(PostRaw), data ?? []);
      if (inserted[0]) return { post: toPost(post.tenantSlug, inserted[0]), inserted: true };
      const { data: existing } = await exec(
        op,
        client
          .from(SOCIAL_POSTS_TABLE)
          .select(POST_COLS)
          .eq("tenant_id", tenant)
          .eq("channel", post.channel)
          .eq("source", post.source)
          .eq("source_id", post.sourceId)
          .eq("source_version", post.sourceVersion)
          .single(),
      );
      return { post: toPost(post.tenantSlug, parse(op, PostRaw, existing)), inserted: false };
    },

    async get(slug, id) {
      const op = "socialPosts.get";
      const tenant = await tenantId(op, slug);
      return tenant === null ? null : postById(op, tenant, slug, id);
    },

    async save(post) {
      const op = "socialPosts.save";
      const tenant = await tenantId(op, post.tenantSlug);
      if (tenant === null || !isUuid(post.id)) throw new Error("social_posts: no such post for this tenant");
      const { data } = await exec(op, client.from(SOCIAL_POSTS_TABLE).update(mutableColumns(post)).eq("tenant_id", tenant).eq("id", post.id).select("id"));
      if (parse(op, z.array(IdRow), data ?? []).length === 0) throw new Error("social_posts: no such post for this tenant");
    },

    async list(slug) {
      const op = "socialPosts.list";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return [];
      const { data } = await exec(
        op,
        client.from(SOCIAL_POSTS_TABLE).select(POST_COLS).eq("tenant_id", tenant).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(5_000),
      );
      return parse(op, z.array(PostRaw), data ?? []).map((r) => toPost(slug, r));
    },

    async stuckPublishing(before) {
      // Every tenant's: the sweep is a worker, not a tenant's request. Each row carries its own tenant's slug.
      const op = "socialPosts.stuckPublishing";
      const { data } = await exec(
        op,
        client.from(SOCIAL_POSTS_TABLE).select(`${POST_COLS}, tenants!inner(slug)`).eq("status", "publishing").lt("updated_at", iso(before)).order("updated_at").limit(1_000),
      );
      return parse(op, z.array(PostRaw.extend({ tenants: TenantSlug })), data ?? []).map((r) => toPost(r.tenants.slug, r));
    },

    async postingMode(slug) {
      const op = "socialPosts.postingMode";
      const tenant = await tenantId(op, slug);
      return tenant === null ? DEFAULT_POSTING_MODE_STATE : modeState(op, tenant);
    },

    async setPostingMode(slug, mode, by, at) {
      const op = "socialPosts.setPostingMode";
      // 0065's social_posting_mode_changes_auto_by_owner, checked before anything is written.
      if (mode === "auto" && by.kind !== "owner") throw new Error("social_posting_mode_changes: only the owner may turn auto-post on");
      const tenant = await mustTenant(op, slug);
      const row = await settings(op, tenant);
      const current = row === null ? DEFAULT_POSTING_MODE_STATE.mode : row.mode;
      if (current === mode) return null;

      const change: PostingModeChange = { id: randomUUID(), tenantSlug: slug, fromMode: current, toMode: mode, changedBy: by.id, changedByKind: by.kind, changedAt: at };
      await exec(
        op,
        client.from(SOCIAL_POSTING_MODE_CHANGES_TABLE).insert({
          id: change.id,
          tenant_id: tenant,
          from_mode: change.fromMode,
          to_mode: change.toMode,
          changed_by: change.changedBy,
          changed_by_kind: change.changedByKind,
          changed_at: iso(at),
        }),
      );

      // Compare and swap: the setting moves only from the state read above. See the header: not one step.
      const next = { mode, mode_change_id: change.id, updated_at: iso(at) };
      let moved: unknown;
      if (row === null) {
        ({ data: moved } = await exec(
          op,
          client.from(SOCIAL_POSTING_SETTINGS_TABLE).upsert({ tenant_id: tenant, ...next }, { onConflict: "tenant_id", ignoreDuplicates: true }).select("tenant_id"),
        ));
      } else {
        const base = client.from(SOCIAL_POSTING_SETTINGS_TABLE).update(next).eq("tenant_id", tenant).eq("mode", row.mode);
        const guarded = row.mode_change_id === null ? base.is("mode_change_id", null) : base.eq("mode_change_id", row.mode_change_id);
        ({ data: moved } = await exec(op, guarded.select("tenant_id")));
      }
      if (parse(op, z.array(TenantRow), moved ?? []).length === 0) {
        throw new DbError("conflict", op, {}, "the posting mode changed while this switch was being written");
      }
      return { ...change };
    },

    async modeChanges(slug) {
      const op = "socialPosts.modeChanges";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return [];
      const { data } = await exec(
        op,
        client.from(SOCIAL_POSTING_MODE_CHANGES_TABLE).select(CHANGE_COLS).eq("tenant_id", tenant).order("changed_at", { ascending: false }).order("id", { ascending: false }).limit(1_000),
      );
      return parse(op, z.array(ChangeRaw), data ?? []).map((c) => ({
        id: c.id,
        tenantSlug: slug,
        fromMode: c.from_mode,
        toMode: c.to_mode,
        changedBy: c.changed_by,
        changedByKind: c.changed_by_kind,
        changedAt: date(c.changed_at),
      }));
    },

    async knownServices(slug) {
      const op = "socialPosts.knownServices";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return null;
      const row = await settings(op, tenant);
      return row?.known_services ?? null;
    },

    async setKnownServices(slug, keys) {
      const op = "socialPosts.setKnownServices";
      const tenant = await mustTenant(op, slug);
      // ON CONFLICT (tenant_id) DO UPDATE of these two columns only: the mode and its switch are never touched here.
      await exec(
        op,
        client.from(SOCIAL_POSTING_SETTINGS_TABLE).upsert({ tenant_id: tenant, known_services: [...new Set(keys)], updated_at: iso(new Date()) }, { onConflict: "tenant_id" }),
      );
    },

    async enqueue(slug, postId, runAfter) {
      const op = "socialPosts.enqueue";
      const tenant = await mustTenant(op, slug);
      const existing = await jobRow(op, tenant, postId);
      if (existing === null) {
        // ON CONFLICT DO NOTHING on jobs (tenant_id, type, period): a double fire queues once.
        await exec(
          op,
          client
            .from("jobs")
            .upsert(
              { tenant_id: tenant, type: SOCIAL_POST_JOB_TYPE, period: postId, run_after: iso(runAfter), attempts: 0, max_attempts: SOCIAL_POST_MAX_ATTEMPTS, status: "pending" },
              { onConflict: "tenant_id,type,period", ignoreDuplicates: true },
            ),
        );
      } else if (existing.status === "pending") {
        await exec(op, client.from("jobs").update({ run_after: iso(runAfter) }).eq("tenant_id", tenant).eq("id", existing.id).eq("status", "pending"));
      } else if (existing.status !== "running") {
        await exec(
          op,
          client
            .from("jobs")
            .update({ status: "pending", run_after: iso(runAfter), attempts: 0, max_attempts: SOCIAL_POST_MAX_ATTEMPTS, last_error: null, locked_by: null, locked_at: null })
            .eq("tenant_id", tenant)
            .eq("id", existing.id)
            .eq("status", existing.status),
        );
      }
      const job = await jobRow(op, tenant, postId);
      if (job === null) throw new DbError("not_found", op, {}, "the queued job is missing");
      return toJob(slug, job);
    },

    async claimDue(now, limit) {
      // A lease by compare and swap on (status, attempts), not FOR UPDATE SKIP LOCKED: see the header.
      const op = "socialPosts.claimDue";
      if (limit <= 0) return [];
      const { data } = await exec(
        op,
        client
          .from("jobs")
          .select(`${JOB_COLS}, tenants!inner(slug)`)
          .eq("type", SOCIAL_POST_JOB_TYPE)
          .eq("status", "pending")
          .lte("run_after", iso(now))
          .order("run_after")
          .order("id")
          .limit(limit),
      );
      const due = parse(op, z.array(JobRaw.extend({ tenants: TenantSlug })), data ?? []);
      const leased: SocialPostJob[] = [];
      for (const j of due) {
        const { data: won } = await exec(
          op,
          client
            .from("jobs")
            .update({ status: "running", attempts: j.attempts + 1, locked_by: "social-posts", locked_at: iso(now) })
            .eq("id", j.id)
            .eq("type", SOCIAL_POST_JOB_TYPE)
            .eq("status", "pending")
            .eq("attempts", j.attempts)
            .select(JOB_COLS),
        );
        const [row] = parse(op, z.array(JobRaw), won ?? []);
        if (row) leased.push(toJob(j.tenants.slug, row));
      }
      return leased;
    },

    async finishJob(id, outcome) {
      const op = "socialPosts.finishJob";
      await exec(
        op,
        client
          .from("jobs")
          .update({ status: outcome.status, last_error: outcome.error ?? null, locked_by: null, locked_at: null })
          .eq("id", id)
          .eq("type", SOCIAL_POST_JOB_TYPE),
      );
    },

    async retryJob(id, runAfter, error) {
      const op = "socialPosts.retryJob";
      await exec(
        op,
        client
          .from("jobs")
          .update({ status: "pending", run_after: iso(runAfter), last_error: error, locked_by: null, locked_at: null })
          .eq("id", id)
          .eq("type", SOCIAL_POST_JOB_TYPE),
      );
    },

    async jobs(slug) {
      const op = "socialPosts.jobs";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return [];
      const { data } = await exec(op, client.from("jobs").select(JOB_COLS).eq("tenant_id", tenant).eq("type", SOCIAL_POST_JOB_TYPE).order("id").limit(5_000));
      return parse(op, z.array(JobRaw), data ?? []).map((r) => toJob(slug, r));
    },
  };
}
