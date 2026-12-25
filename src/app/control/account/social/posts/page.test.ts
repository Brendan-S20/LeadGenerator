import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /account/social/posts and /account/blog through the real pages and
 * actions (issue #180), on the fakes: the flag hides both; on, a product's
 * drafts show for each channel, the owner approves through the form, the
 * approve or auto-post choice is recorded with the session's account id,
 * and a failed post shows its reason with a retry button.
 */

const state = vi.hoisted(() => ({ redirects: [] as string[], signedOut: false }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }), headers: async () => new Headers({ host: "customerready.app" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => (state.signedOut ? null : { slug: "woodward-plumbing", accountId: "acct_owner_session", email: "owner@fixture.test" }),
}));

const { default: PostsPage } = await import("./page");
const { allowPostingAction, modeAction, postAction, stopPostingAction } = await import("./actions");
const { default: BlogPage } = await import("../../blog/page");
const { saveBlogAction } = await import("../../blog/actions");
const { setPostDepsForTests, setBlogStoreForTests } = await import("@/app/_lib/social/posts-wiring");
const { postsHarness, PRODUCT, SLUG, PHOTO } = await import("@/app/_lib/social/posts-testing");
const { onProductCreated } = await import("@/app/_lib/social/triggers");
const { runSocialPublishing } = await import("@/app/_lib/social/publisher");
const { COMPOSER_MESSAGES, POSTS_CONSENT_WORDING, POST_FAILURE_LINES, INSTAGRAM_PHOTO_LINE } = await import("@/app/_lib/social/post-copy");
const { memoryBlogStore } = await import("@/lib/providers/db/blog-posts");

let saved: string | undefined;

async function render(q: Record<string, string> = {}): Promise<string> {
  return renderToStaticMarkup(await PostsPage({ searchParams: Promise.resolve(q) })).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
}

async function act(fn: (fd: FormData) => Promise<void>, fields: Record<string, string>): Promise<string> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  await expect(fn(fd)).rejects.toThrow("NEXT_REDIRECT");
  return state.redirects.at(-1)!;
}

beforeEach(() => {
  saved = process.env.SOCIAL_POSTING_LIVE;
  delete process.env.SOCIAL_POSTING_LIVE;
  state.redirects.length = 0;
  state.signedOut = false;
});

afterEach(() => {
  if (saved === undefined) delete process.env.SOCIAL_POSTING_LIVE;
  else process.env.SOCIAL_POSTING_LIVE = saved;
  setPostDepsForTests(undefined);
  setBlogStoreForTests(undefined);
});

describe("SOCIAL_POSTING_LIVE off", () => {
  it("every forward act redirects home without a write; choosing approve-first and turning posting off still work", async () => {
    const h = await postsHarness();
    setPostDepsForTests({ ...h.deps, enabled: undefined });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    await expect(BlogPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
    const [post] = await h.posts.list(SLUG);
    expect(await act(postAction, { op: "approve", id: post!.id, text: post!.text })).toBe("/account");
    expect(await act(allowPostingAction, { agree: "yes" })).toBe("/account");
    expect(await act(saveBlogAction, { title: "x", body: "y", publishOn: "2026-11-11" })).toBe("/account");
    expect(await act(modeAction, { mode: "auto" })).toBe("/account");
    expect((await h.posts.get(SLUG, post!.id))!.status).toBe("drafted");
    expect(await h.posts.modeChanges(SLUG)).toEqual([]);
    expect(await act(() => stopPostingAction(), {})).toBe("/account");
    expect(await h.gbp.activeGrant(SLUG, "posts")).toBeNull();
    // With the permission gone there is nothing to turn off, so the page is the 404 again.
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("an owner with a live permission gets the turn-off control and nothing else", async () => {
    const h = await postsHarness();
    setPostDepsForTests({ ...h.deps, enabled: undefined });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const html = await render();
    expect(html).toContain("data-posts-stop");
    expect(html).not.toMatch(/data-posts-allow|data-post-|data-mode|data-channel|\/account\/social"/);
    // A turn-off that fails leaves the owner on the page to press it again.
    vi.spyOn(h.gbp, "revokeGrants").mockRejectedValueOnce(new Error("db down"));
    expect(await act(() => stopPostingAction(), {})).toBe("/account/social/posts?posts=failed");
    expect(await render({ posts: "failed" })).toContain(COMPOSER_MESSAGES.failed!.line);
    state.signedOut = true;
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("a permission that cannot be read shows as a failure, not as no permission", async () => {
    const h = await postsHarness();
    setPostDepsForTests({ ...h.deps, enabled: undefined });
    vi.spyOn(h.gbp, "activeGrant").mockRejectedValue(new Error("db down"));
    const html = await render();
    expect(html).toContain("data-posts-stop");
    expect(html).toContain(COMPOSER_MESSAGES.failed!.line);
    vi.spyOn(h.gbp, "revokeGrants").mockRejectedValueOnce(new Error("db down"));
    expect(await act(() => stopPostingAction(), {})).toBe("/account/social/posts?posts=failed");
  });

  it("is 404 for an owner with no permission", async () => {
    const h = await postsHarness({ consent: false });
    setPostDepsForTests({ ...h.deps, enabled: undefined });
    await expect(render()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("SOCIAL_POSTING_LIVE on", () => {
  beforeEach(() => {
    process.env.SOCIAL_POSTING_LIVE = "true";
  });

  it("with no permission, shows approve-first as the choice even while auto-post is still stored", async () => {
    const h = await postsHarness({ consent: false });
    setPostDepsForTests(h.deps);
    await h.posts.setPostingMode(SLUG, "auto", { id: "owner-1", kind: "owner" }, new Date("2026-11-11T15:00:00Z"));
    const html = await render({ posts: "consent_off" });
    expect(html).toContain(COMPOSER_MESSAGES.consent_off!.line);
    expect(html).toMatch(/<input type="radio" data-mode="approve"[^>]* checked=""/);
    expect(html).toMatch(/<input type="radio" disabled="" data-mode="auto"/);
  });

  it("shows a draft per channel, the Instagram photo rule, and the consent wording until posting is allowed", async () => {
    const h = await postsHarness({ consent: false });
    setPostDepsForTests(h.deps);
    await onProductCreated(SLUG, { ...PRODUCT, photos: [] }, h.deps);
    const html = await render();
    for (const c of ["facebook", "google", "instagram"]) expect(html).toContain(`data-channel="${c}"`);
    expect(html).toContain(INSTAGRAM_PHOTO_LINE);
    expect(html).toContain('data-post-violations="photo_required"');
    expect(html).toContain(POSTS_CONSENT_WORDING);
    expect(html).toMatch(/<input type="radio" disabled="" data-mode="auto"/);
    expect(html).not.toMatch(/EAA[A-Za-z0-9]+/);
    expect(await act(allowPostingAction, {})).toBe("/account/social/posts?posts=consent_box#consent");
    expect(await act(allowPostingAction, { agree: "yes" })).toBe("/account/social/posts?posts=consent_on#consent");
    expect((await h.gbp.activeGrant(SLUG, "posts"))?.grantedBy).toBe("acct_owner_session");
  });

  it("approving through the form saves the owner's edit, then approves exactly that; an Instagram draft without a photo is refused with the reason", async () => {
    const h = await postsHarness();
    setPostDepsForTests(h.deps);
    await onProductCreated(SLUG, { ...PRODUCT, photos: [] }, h.deps);
    const rows = await h.posts.list(SLUG);
    const fb = rows.find((r) => r.channel === "facebook")!;
    const ig = rows.find((r) => r.channel === "instagram")!;
    expect(await act(postAction, { op: "approve", id: fb.id, text: "Rent a drain snake from us.", photo: "" })).toBe(`/account/social/posts?posts=approved#post-${fb.id}`);
    expect((await h.posts.get(SLUG, fb.id))!).toMatchObject({ status: "approved", text: "Rent a drain snake from us.", ownerEdited: true, approvedBy: "acct_owner_session" });
    expect(await act(postAction, { op: "approve", id: ig.id, text: ig.text, photo: "" })).toBe(`/account/social/posts?posts=checks&why=photo_required#post-${ig.id}`);
    expect(await act(postAction, { op: "approve", id: ig.id, text: ig.text, photo: PHOTO })).toBe(`/account/social/posts?posts=approved#post-${ig.id}`);
    expect(await act(postAction, { op: "schedule", id: rows.find((r) => r.channel === "google")!.id, text: "x", at: "not-a-time" })).toContain("posts=schedule");
  });

  it("offers no approval while no post can go out, and refuses one sent anyway", async () => {
    const h = await postsHarness({ google: false });
    const deps = { ...h.deps, postNoticeReady: undefined };
    setPostDepsForTests(deps);
    await onProductCreated(SLUG, { ...PRODUCT, photos: [] }, deps);
    const rows = await h.posts.list(SLUG);
    const fb = rows.find((r) => r.channel === "facebook")!;
    const html = await render();
    expect(html).toContain("data-post-save");
    expect(html).toContain("data-post-skip");
    expect(html).not.toMatch(/data-post-approve|data-post-schedule/);
    expect(html).not.toContain(INSTAGRAM_PHOTO_LINE);
    for (const op of ["approve", "schedule"]) expect(await act(postAction, { op, id: fb.id, text: fb.text, photo: "", at: "2027-01-05T10:00" })).toBe(`/account/social/posts?posts=invalid#post-${fb.id}`);
    expect((await h.posts.get(SLUG, fb.id))!.status).toBe("drafted");
    expect(await render({ posts: "saved" })).not.toContain(COMPOSER_MESSAGES.saved!.line);
    expect(await render({ posts: "saved" })).toContain(">Saved.<");
    // Auto-post approves nothing either.
    await act(modeAction, { mode: "auto" });
    await onProductCreated(SLUG, { ...PRODUCT, id: "p-2", name: "Drain auger" }, deps);
    expect((await h.posts.list(SLUG)).map((p) => p.status)).not.toContain("approved");
  });

  it("offers no retry while no post can go out", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    setPostDepsForTests(h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await act(postAction, { op: "approve", id: fb!.id, text: fb!.text, photo: PHOTO });
    h.meta.revokePage("100200300400500");
    await runSocialPublishing(h.publisher);
    setPostDepsForTests({ ...h.deps, postNoticeReady: undefined });
    expect(await render()).not.toContain("data-post-retry");
    expect(await act(postAction, { op: "retry", id: fb!.id })).toBe(`/account/social/posts?posts=invalid#post-${fb!.id}`);
    expect((await h.posts.get(SLUG, fb!.id))!.status).toBe("failed");
  });

  it("the approve or auto-post choice is recorded with the session's account id and the time", async () => {
    const h = await postsHarness();
    setPostDepsForTests(h.deps);
    expect(await act(modeAction, { mode: "auto" })).toBe("/account/social/posts?posts=mode_saved#mode");
    const [change] = await h.posts.modeChanges(SLUG);
    expect(change).toMatchObject({ fromMode: "approve", toMode: "auto", changedBy: "acct_owner_session", changedByKind: "owner", changedAt: h.now() });
    expect(await render()).toContain("data-mode-changed");
    expect(await act(modeAction, { mode: "sometimes" })).toBe("/account/social/posts?posts=invalid#mode");
  });

  it("a failed post shows failed with the reason and a retry button; the retry queues it", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    setPostDepsForTests(h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await act(postAction, { op: "approve", id: fb!.id, text: fb!.text, photo: PHOTO });
    h.meta.revokePage("100200300400500");
    await runSocialPublishing(h.publisher);
    const html = await render();
    expect(html).toContain('data-post-status="failed"');
    expect(html).toContain('data-post-failure="reconnect_needed"');
    expect(html).toContain(POST_FAILURE_LINES.reconnect_needed);
    expect(html).toContain("data-post-retry");
    expect(await act(postAction, { op: "retry", id: fb!.id })).toBe(`/account/social/posts?posts=retrying#post-${fb!.id}`);
    expect((await h.posts.get(SLUG, fb!.id))!.status).toBe("approved");
  });

  it("a new blog post drafts a social post for each connected account", async () => {
    const h = await postsHarness({ google: false });
    const blog = memoryBlogStore();
    setPostDepsForTests(h.deps);
    setBlogStoreForTests(blog);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Detroit" }).format(new Date());
    expect(await act(saveBlogAction, { title: "Winter pipe care", body: "Open cabinet doors on cold nights.", publishOn: today, photo: PHOTO })).toBe("/account/blog?blog=created");
    const drafts = await h.posts.list(SLUG);
    expect(drafts.map((d) => [d.channel, d.source, d.photoMediaId]).sort()).toEqual([
      ["facebook", "blog", PHOTO],
      ["instagram", "blog", PHOTO],
    ]);
    const html = renderToStaticMarkup(await BlogPage({ searchParams: Promise.resolve({ blog: "created" }) }));
    expect(html).toContain("Winter pipe care");
  });
});
