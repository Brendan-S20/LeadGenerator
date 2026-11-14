import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BLOG_POSTS_TABLE, BLOG_SLUG_MAX, blogSlugOf, type BlogPost, type BlogStore } from "./blog-posts";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";

/**
 * `BlogStore` over migration 0065's `blog_posts` (issue #180, #213). Service
 * role only: 0065 leaves no grant to anon or authenticated and adds no RLS
 * policy, so this adapter is the only reader and writer, and every query is
 * filtered by the tenant id resolved from the slug (ADR-0017). Another
 * tenant's id reads as not found, cannot be edited, and is not removed.
 *
 * NOT WIRED. 0065 is unapplied, and `src/app/_lib/social/posts-wiring.ts`
 * still returns null in postgres mode. Today the only caller is
 * `social-posts.pg.test.ts`, which runs `defineSocialIsolationSuite` over
 * this adapter on scratch Postgres.
 *
 * The slug is picked as the memory store picks it (the title's slug, then
 * `-2`, `-3` and so on within the tenant). 0065's blog_posts_slug_once
 * (tenant_id, slug) is the real guard: two saves racing for one slug get one
 * row each, the second on the next free number.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IdRow = z.object({ id: z.string() });
const SlugRow = z.object({ slug: z.string() });

const BlogRaw = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  body: z.string(),
  photo_media_id: z.string().nullable(),
  publish_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  created_by: z.string(),
  created_at: Timestamp,
  updated_at: Timestamp,
});
const BLOG_COLS = "id, slug, title, body, photo_media_id, publish_on, created_by, created_at, updated_at";
const SLUG_TRIES = 5;

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export interface PostgresBlogOptions extends DbClientOptions {
  readonly client?: DbClient;
}

function toPost(slug: string, r: z.infer<typeof BlogRaw>): BlogPost {
  return {
    id: r.id,
    tenantSlug: slug,
    slug: r.slug,
    title: r.title,
    body: r.body,
    photoMediaId: r.photo_media_id,
    publishOn: r.publish_on,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

export function postgresBlogStore(options: PostgresBlogOptions = {}): BlogStore {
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

  async function freeSlug(op: string, tenant: string, title: string): Promise<string> {
    const base = blogSlugOf(title);
    // Slugs are [a-z0-9-] only, so the prefix carries no LIKE wildcard.
    const { data } = await exec(op, client.from(BLOG_POSTS_TABLE).select("slug").eq("tenant_id", tenant).like("slug", `${base.slice(0, BLOG_SLUG_MAX - 4)}%`).limit(10_000));
    const taken = new Set(parse(op, z.array(SlugRow), data ?? []).map((r) => r.slug));
    let s = base;
    for (let n = 2; taken.has(s); n += 1) s = `${base.slice(0, BLOG_SLUG_MAX - 4)}-${n}`;
    return s;
  }

  return {
    async save(slug, draft, by, at) {
      const op = "blog.save";
      const tenant = await tenantId(op, slug);
      if (draft.id !== undefined) {
        if (tenant === null || !UUID.test(draft.id)) throw new Error("blog_posts: no such post for this tenant");
        const { data } = await exec(
          op,
          client
            .from(BLOG_POSTS_TABLE)
            .update({ title: draft.title, body: draft.body, photo_media_id: draft.photoMediaId, publish_on: draft.publishOn, updated_at: at.toISOString() })
            .eq("tenant_id", tenant)
            .eq("id", draft.id)
            .select(BLOG_COLS),
        );
        const [row] = parse(op, z.array(BlogRaw), data ?? []);
        if (!row) throw new Error("blog_posts: no such post for this tenant");
        return { post: toPost(slug, row), created: false };
      }
      if (tenant === null) throw new DbError("not_found", op, {}, "no such tenant");
      for (let attempt = 1; ; attempt += 1) {
        const s = await freeSlug(op, tenant, draft.title);
        try {
          const { data } = await exec(
            op,
            client
              .from(BLOG_POSTS_TABLE)
              .insert({
                id: randomUUID(),
                tenant_id: tenant,
                slug: s,
                title: draft.title,
                body: draft.body,
                photo_media_id: draft.photoMediaId,
                publish_on: draft.publishOn,
                created_by: by,
                created_at: at.toISOString(),
                updated_at: at.toISOString(),
              })
              .select(BLOG_COLS)
              .single(),
          );
          return { post: toPost(slug, parse(op, BlogRaw, data)), created: true };
        } catch (error) {
          // Another save took the slug between the read and the insert: pick again.
          if (error instanceof DbError && error.kind === "conflict" && attempt < SLUG_TRIES) continue;
          throw error;
        }
      }
    },

    async get(slug, id) {
      const op = "blog.get";
      const tenant = await tenantId(op, slug);
      if (tenant === null || !UUID.test(id)) return null;
      const { data } = await exec(op, client.from(BLOG_POSTS_TABLE).select(BLOG_COLS).eq("tenant_id", tenant).eq("id", id).maybeSingle());
      return data === null || data === undefined ? null : toPost(slug, parse(op, BlogRaw, data));
    },

    async bySlug(slug, s) {
      const op = "blog.bySlug";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return null;
      const { data } = await exec(op, client.from(BLOG_POSTS_TABLE).select(BLOG_COLS).eq("tenant_id", tenant).eq("slug", s).maybeSingle());
      return data === null || data === undefined ? null : toPost(slug, parse(op, BlogRaw, data));
    },

    async list(slug) {
      const op = "blog.list";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return [];
      const { data } = await exec(
        op,
        client
          .from(BLOG_POSTS_TABLE)
          .select(BLOG_COLS)
          .eq("tenant_id", tenant)
          .order("publish_on", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(5_000),
      );
      return parse(op, z.array(BlogRaw), data ?? []).map((r) => toPost(slug, r));
    },

    async remove(slug, id) {
      const op = "blog.remove";
      const tenant = await tenantId(op, slug);
      if (tenant === null || !UUID.test(id)) return false;
      const { data } = await exec(op, client.from(BLOG_POSTS_TABLE).delete().eq("tenant_id", tenant).eq("id", id).select("id"));
      return parse(op, z.array(IdRow), data ?? []).length > 0;
    },
  };
}
