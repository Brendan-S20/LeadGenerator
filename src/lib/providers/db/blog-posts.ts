import { randomUUID } from "node:crypto";

/**
 * The smallest blog on a tenant site (issue #180, migration 0065): a title,
 * a body of plain paragraphs, at most one photo (an approved owner upload,
 * ADR-0019), and a publish date. The owner writes it; nothing here is model
 * copy. A post shows on and after its publish date, in the business's own
 * time zone. Removing a post takes it off the site at once.
 *
 * Tenant-scoped with the 0001 `owns_tenant` policy would let an owner's
 * session write past the checks, so 0065 makes it service role only, like
 * the shop catalog's write path. The in-memory store is below; the postgres
 * adapter is blog-posts-postgres.ts (#213), run against scratch Postgres by
 * social-posts.pg.test.ts and not wired until 0065 is applied.
 */

export const BLOG_POSTS_TABLE = "blog_posts";
export const BLOG_TITLE_MAX = 120;
export const BLOG_BODY_MAX = 10_000;
export const BLOG_SLUG_MAX = 80;

export interface BlogPost {
  readonly id: string;
  readonly tenantSlug: string;
  /** The path piece under /blog/, unique per tenant, fixed once written. */
  readonly slug: string;
  readonly title: string;
  readonly body: string;
  readonly photoMediaId: string | null;
  /** YYYY-MM-DD in the business's own time zone. */
  readonly publishOn: string;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface BlogPostDraft {
  readonly id?: string;
  readonly title: string;
  readonly body: string;
  readonly photoMediaId: string | null;
  readonly publishOn: string;
}

export interface BlogStore {
  /** Inserts (no id) or updates (the tenant's own id). The slug is set on insert and kept. */
  save(tenantSlug: string, draft: BlogPostDraft, by: string, at: Date): Promise<{ post: BlogPost; created: boolean }>;
  get(tenantSlug: string, id: string): Promise<BlogPost | null>;
  bySlug(tenantSlug: string, slug: string): Promise<BlogPost | null>;
  /** Newest publish date first. */
  list(tenantSlug: string): Promise<BlogPost[]>;
  remove(tenantSlug: string, id: string): Promise<boolean>;
}

/** A URL piece from the title: lower case, hyphens, at most 80 characters. */
export function blogSlugOf(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, BLOG_SLUG_MAX)
      .replace(/-+$/, "") || "post"
  );
}

export function memoryBlogStore(): BlogStore {
  const rows = new Map<string, BlogPost>();
  const mine = (slug: string) => [...rows.values()].filter((r) => r.tenantSlug === slug);
  return {
    async save(slug, draft, by, at) {
      if (draft.id) {
        const prev = rows.get(draft.id);
        if (!prev || prev.tenantSlug !== slug) throw new Error("blog_posts: no such post for this tenant");
        const next: BlogPost = { ...prev, title: draft.title, body: draft.body, photoMediaId: draft.photoMediaId, publishOn: draft.publishOn, updatedAt: at };
        rows.set(prev.id, next);
        return { post: { ...next }, created: false };
      }
      const base = blogSlugOf(draft.title);
      const taken = new Set(mine(slug).map((r) => r.slug));
      let s = base;
      for (let n = 2; taken.has(s); n += 1) s = `${base.slice(0, BLOG_SLUG_MAX - 4)}-${n}`;
      const post: BlogPost = { id: randomUUID(), tenantSlug: slug, slug: s, title: draft.title, body: draft.body, photoMediaId: draft.photoMediaId, publishOn: draft.publishOn, createdBy: by, createdAt: at, updatedAt: at };
      rows.set(post.id, post);
      return { post: { ...post }, created: true };
    },
    async get(slug, id) {
      const r = rows.get(id);
      return r && r.tenantSlug === slug ? { ...r } : null;
    },
    async bySlug(slug, s) {
      const r = mine(slug).find((p) => p.slug === s);
      return r ? { ...r } : null;
    },
    async list(slug) {
      return mine(slug)
        .sort((a, b) => (a.publishOn === b.publishOn ? b.createdAt.getTime() - a.createdAt.getTime() : a.publishOn < b.publishOn ? 1 : -1))
        .map((r) => ({ ...r }));
    },
    async remove(slug, id) {
      const r = rows.get(id);
      if (!r || r.tenantSlug !== slug) return false;
      rows.delete(id);
      return true;
    },
  };
}
