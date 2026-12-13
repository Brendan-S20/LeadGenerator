import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultSocialCronDeps, handleSocialPostsCron } from "@/app/api/cron/social-posts/handler";
import { ownerApprovePost } from "./posts";
import { appPublisherDeps, setPostDepsForTests, setPostsConsentStoreForTests, setSocialPostsStoreForTests } from "./posts-wiring";
import { OWNER, PRODUCT, SLUG, postsHarness } from "./posts-testing";
import { runSocialPublishing } from "./publisher";
import { onProductCreated } from "./triggers";
import { setMetaProviderForTests, setSocialStoreForTests, setSocialTokenKeyForTests } from "./wiring";

/** Issue #676: what the scheduled publishing job is wired to. */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setPostDepsForTests(undefined);
  setPostsConsentStoreForTests(undefined);
  setSocialPostsStoreForTests(undefined);
  setMetaProviderForTests(null);
  setSocialStoreForTests(undefined);
  setSocialTokenKeyForTests(undefined);
});

describe("the scheduled publishing job's wiring", () => {
  it("in postgres mode with posting on, runs over the posts tables instead of answering not_configured", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown) => {
      urls.push(String(input instanceof Request ? input.url : input));
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_testonly0000000000000000");
    vi.stubEnv("SOCIAL_POSTING_LIVE", "true");
    vi.stubEnv("CRON_SECRET", "s".repeat(32));
    const res = await handleSocialPostsCron(`Bearer ${"s".repeat(32)}`, defaultSocialCronDeps());
    expect(await res.json()).toEqual({ status: "ran", published: 0, retrying: 0, failed: 0, skipped: 0 });
    expect(urls.some((u) => u.includes("/social_posts"))).toBe(true);
  });

  it("with only the test site switched on, runs instead of answering not_configured", async () => {
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_testonly0000000000000000");
    vi.stubEnv("SOCIAL_POSTING_LIVE", "");
    vi.stubEnv("SOCIAL_TEST_SITES", "brendan-test-roofing");
    vi.stubEnv("CRON_SECRET", "s".repeat(32));
    const res = await handleSocialPostsCron(`Bearer ${"s".repeat(32)}`, defaultSocialCronDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ran", published: 0, retrying: 0, failed: 0, skipped: 0 });
  });

  it("never reaches Facebook or Instagram, even for a connected tenant with approved posts", async () => {
    const h = await postsHarness();
    await onProductCreated(SLUG, PRODUCT, h.deps);
    for (const p of await h.posts.list(SLUG)) {
      if (p.channel !== "google") await ownerApprovePost(SLUG, { postId: p.id, userId: OWNER, scheduledFor: null }, h.deps);
    }
    setSocialPostsStoreForTests(h.posts);
    setPostsConsentStoreForTests(h.gbp);
    setSocialStoreForTests(h.social);
    setMetaProviderForTests(h.meta);
    setSocialTokenKeyForTests(h.publisher.key);
    setPostDepsForTests(h.deps);
    expect(await runSocialPublishing(appPublisherDeps())).toEqual({ status: "ran", published: 0, retrying: 0, failed: 2, skipped: 0 });
    expect(h.meta.posts).toEqual([]);
    const rows = (await h.posts.list(SLUG)).filter((p) => p.channel !== "google");
    expect(rows.map((p) => [p.status, p.failure])).toEqual([["failed", "not_connected"], ["failed", "not_connected"]]);
    expect((await h.gbp.actions(SLUG)).filter((a) => a.class === "posts")).toEqual([]);
  });
});
