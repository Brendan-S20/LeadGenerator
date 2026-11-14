import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SocialPost } from "@/lib/social/post-state";
import type { BlogStore } from "./blog-posts";
import type { SocialPostsStore } from "./social-posts";

/**
 * Tenant isolation for every table migration 0065 adds, at the store layer
 * (issue #180, ADR-0017, ADR-0062 flip blocker): a call for slug A never
 * reads or changes slug B's social posts, posting mode, mode switches, known
 * services, publishing jobs or blog posts, and an id from B is answered as
 * not found.
 *
 * Not a test file. Run by `social-posts-isolation.test.ts` over the
 * in-memory stores, and by `social-posts.pg.test.ts` over the postgres
 * adapters (social-posts-postgres.ts, blog-posts-postgres.ts, #213) on
 * scratch Postgres through the service-role client the app uses. That
 * second run is the adapter test Compliance requires before 0065 is applied.
 *
 * 0065 adds no RLS policy (RLS on, no policy, service role only), and its
 * two functions (issue #216) are service_role execute only, so the store
 * layer is the only path a tenant's request can take.
 */

export interface SocialIsolationWorld {
  readonly social: SocialPostsStore;
  readonly blog: BlogStore;
  readonly a: string;
  readonly b: string;
}

const AT = new Date("2026-11-13T12:00:00.000Z");

export function socialPostFixture(tenantSlug: string, over: Partial<SocialPost> = {}): SocialPost {
  return {
    id: randomUUID(),
    tenantSlug,
    channel: "facebook",
    source: "service",
    sourceId: "drain-cleaning",
    sourceVersion: "v1",
    status: "drafted",
    text: "Drain cleaning, same day in most of town.",
    photoMediaId: null,
    linkUrl: null,
    ownerEdited: false,
    scheduledFor: null,
    approvalKind: null,
    approvedBy: null,
    approvedAt: null,
    approvedHash: null,
    attempts: 0,
    failure: null,
    failedAt: null,
    externalId: null,
    externalUrl: null,
    actionLogId: null,
    publishKey: null,
    sendStartedAt: null,
    publishedAt: null,
    skippedAt: null,
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

async function refuses(run: () => Promise<unknown>): Promise<void> {
  let threw = false;
  try {
    await run();
  } catch {
    threw = true;
  }
  expect(threw).toBe(true);
}

export function defineSocialIsolationSuite(label: string, world: () => Promise<SocialIsolationWorld>): void {
  describe(`tenant isolation for 0065 (${label}): slug A never reads or changes slug B`, () => {
    it("social_posts: B's posts are not in A's reads, and A cannot overwrite one", async () => {
      const w = await world();
      const { post } = await w.social.insertDraft(socialPostFixture(w.b));
      expect(await w.social.get(w.a, post.id)).toBeNull();
      expect(await w.social.list(w.a)).toEqual([]);
      await refuses(() => w.social.save({ ...post, tenantSlug: w.a, text: "Taken over" }));
      expect(await w.social.get(w.b, post.id)).toEqual(post);
    });

    it("social_posts: the same channel, source and version drafts once per tenant, not once across tenants", async () => {
      const w = await world();
      const b = await w.social.insertDraft(socialPostFixture(w.b));
      const a = await w.social.insertDraft(socialPostFixture(w.a));
      expect(b.inserted).toBe(true);
      expect(a.inserted).toBe(true);
      expect(a.post.id).not.toBe(b.post.id);
      expect((await w.social.list(w.a)).map((p) => p.id)).toEqual([a.post.id]);
      expect((await w.social.list(w.b)).map((p) => p.id)).toEqual([b.post.id]);
    });

    it("social_posting_settings and social_posting_mode_changes: B's switch to auto leaves A on approve-first", async () => {
      const w = await world();
      const change = await w.social.setPostingMode(w.b, "auto", { id: "owner-b", kind: "owner" }, AT);
      expect(change?.toMode).toBe("auto");
      expect((await w.social.postingMode(w.a)).mode).toBe("approve");
      expect((await w.social.postingMode(w.a)).changeId).toBeNull();
      expect(await w.social.modeChanges(w.a)).toEqual([]);
      expect((await w.social.modeChanges(w.b)).map((c) => c.id)).toEqual([change!.id]);
    });

    it("social_posting_settings.known_services: B's services are not A's", async () => {
      const w = await world();
      await w.social.setKnownServices(w.b, ["drain-cleaning", "water-heaters"]);
      expect(await w.social.knownServices(w.a)).toBeNull();
      await w.social.setKnownServices(w.a, ["roof-repair"]);
      expect(await w.social.knownServices(w.b)).toEqual(["drain-cleaning", "water-heaters"]);
    });

    it("jobs of type social_post: B's queued publish is not in A's jobs", async () => {
      const w = await world();
      const { post } = await w.social.insertDraft(socialPostFixture(w.b));
      await w.social.enqueue(w.b, post.id, AT);
      expect(await w.social.jobs(w.a)).toEqual([]);
      expect((await w.social.jobs(w.b)).map((j) => j.postId)).toEqual([post.id]);
    });

    it("blog_posts: B's posts are not in A's reads, and A cannot edit or remove one", async () => {
      const w = await world();
      const draft = { title: "Spring tune-up", body: "Book a spring tune-up.", photoMediaId: null, publishOn: "2026-11-13" };
      const { post } = await w.blog.save(w.b, draft, "owner-b", AT);
      expect(await w.blog.get(w.a, post.id)).toBeNull();
      expect(await w.blog.bySlug(w.a, post.slug)).toBeNull();
      expect(await w.blog.list(w.a)).toEqual([]);
      await refuses(() => w.blog.save(w.a, { ...draft, id: post.id, title: "Taken" }, "owner-a", AT));
      expect(await w.blog.remove(w.a, post.id)).toBe(false);
      expect(await w.blog.get(w.b, post.id)).toEqual(post);
    });

    it("blog_posts: a slug is unique per tenant only", async () => {
      const w = await world();
      const draft = { title: "Spring tune-up", body: "Book a spring tune-up.", photoMediaId: null, publishOn: "2026-11-13" };
      const b = await w.blog.save(w.b, draft, "owner-b", AT);
      const a = await w.blog.save(w.a, draft, "owner-a", AT);
      expect(a.post.slug).toBe(b.post.slug);
      expect((await w.blog.bySlug(w.a, a.post.slug))?.id).toBe(a.post.id);
      expect((await w.blog.bySlug(w.b, b.post.slug))?.id).toBe(b.post.id);
    });
  });
}
