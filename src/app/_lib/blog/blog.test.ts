import { describe, expect, it } from "vitest";
import { memoryBlogStore } from "@/lib/providers/db/blog-posts";
import { blogRouteOf, normalizeBody, removeBlogPost, saveBlogPost, visibleBlogPosts } from "./blog";

/** Issue #180: the owner's blog post rules, before anything is stored. */

const PHOTO = "5b0c3f0e-8f3e-4c55-9a51-0d3c1c1f7a01";
const deps = (store = memoryBlogStore(), enabled = true) => ({ store, enabled, now: () => new Date("2026-11-11T12:00:00Z"), photoUsable: async (_s: string, id: string) => id === PHOTO });
const form = (over = {}) => ({ id: null, title: "Spring checklist", body: "Clean the gutters.\r\n\r\n\r\n\r\nCheck the flashing.", photoMediaId: null, publishOn: "2026-11-11", ...over });

describe("saveBlogPost", () => {
  it("stores a clean post with a slug from its title, blank runs folded", async () => {
    const d = deps();
    const out = await saveBlogPost("t", form({ photoMediaId: PHOTO }), "acct", d);
    expect(out.ok && out.created).toBe(true);
    expect(out.ok && out.post).toMatchObject({ slug: "spring-checklist", body: "Clean the gutters.\n\nCheck the flashing.", photoMediaId: PHOTO, createdBy: "acct" });
    const again = await saveBlogPost("t", form(), "acct", d);
    expect(again.ok && again.post.slug).toBe("spring-checklist-2");
  });

  it("refuses an empty or long title or body, a bad date, a photo that is not the owner's approved upload, and banned copy", async () => {
    const d = deps();
    expect(await saveBlogPost("t", form({ title: " " }), "a", d)).toEqual({ ok: false, reason: "title" });
    expect(await saveBlogPost("t", form({ title: "x".repeat(121) }), "a", d)).toEqual({ ok: false, reason: "title" });
    expect(await saveBlogPost("t", form({ body: "" }), "a", d)).toEqual({ ok: false, reason: "body" });
    expect(await saveBlogPost("t", form({ publishOn: "2026-02-30" }), "a", d)).toEqual({ ok: false, reason: "date" });
    expect(await saveBlogPost("t", form({ photoMediaId: "7d1e2c55-1111-4a2b-9c3d-000000000009" }), "a", d)).toEqual({ ok: false, reason: "photo" });
    expect(await saveBlogPost("t", form({ body: "Our roofers are second to none." }), "a", d)).toEqual({ ok: false, reason: "copy" });
    expect(await saveBlogPost("t", form({ body: "Fast \u2014 and tidy." }), "a", d)).toEqual({ ok: false, reason: "copy" });
    expect(await saveBlogPost("t", form({ body: "Leave us a review and get $20 off your next visit." }), "a", d)).toEqual({ ok: false, reason: "copy" });
    expect(await d.store.list("t")).toEqual([]);
  });

  it("edits only the tenant's own post; another tenant's id is not found", async () => {
    const d = deps();
    const out = await saveBlogPost("t", form(), "a", d);
    const id = out.ok ? out.post.id : "";
    expect((await saveBlogPost("t", form({ id, title: "Spring roof checklist" }), "a", d)).ok).toBe(true);
    expect((await d.store.get("t", id))?.slug).toBe("spring-checklist");
    expect(await saveBlogPost("other", form({ id }), "a", d)).toEqual({ ok: false, reason: "not_found" });
    expect(await removeBlogPost("other", id, d)).toBe(false);
    expect(await removeBlogPost("t", id, d)).toBe(true);
  });

  it("refuses everything with SOCIAL_POSTING_LIVE off, or with no store", async () => {
    expect(await saveBlogPost("t", form(), "a", deps(memoryBlogStore(), false))).toEqual({ ok: false, reason: "unavailable" });
    expect(await saveBlogPost("t", form(), "a", { ...deps(), store: null })).toEqual({ ok: false, reason: "unavailable" });
    expect(await saveBlogPost("t", form(), "a", { store: memoryBlogStore(), photoUsable: async () => true })).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("routes and visibility", () => {
  it("names only /blog and /blog/<slug>", () => {
    expect(blogRouteOf("/blog")).toEqual({ kind: "list" });
    expect(blogRouteOf("/blog/spring-checklist")).toEqual({ kind: "post", slug: "spring-checklist" });
    for (const p of ["/blog/", "/blog/A", "/blog/a/b", "/blogs", "/blog/../x"]) expect(blogRouteOf(p)).toBeNull();
  });
  it("a post shows on and after its publish day", () => {
    const at = new Date();
    const p = (publishOn: string) => ({ id: publishOn, tenantSlug: "t", slug: publishOn, title: "t", body: "b", photoMediaId: null, publishOn, createdBy: "a", createdAt: at, updatedAt: at });
    expect(visibleBlogPosts([p("2026-11-12"), p("2026-11-11"), p("2026-11-10")], "2026-11-11").map((x) => x.publishOn)).toEqual(["2026-11-11", "2026-11-10"]);
    expect(normalizeBody(" a \n\n\n\n b ")).toBe("a\n\n b");
  });
});
