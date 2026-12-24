import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultSocialCronDeps, handleSocialPostsCron } from "@/app/api/cron/social-posts/handler";
import { ownerApprovePost, ownerRetryPost, setPostingMode } from "./posts";
import { RETRYABLE_FAILURES } from "./post-copy";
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
    // The notice gate is opened here so the run gets as far as Meta.
    expect(await runSocialPublishing({ ...appPublisherDeps(), postNoticeReady: async () => true })).toEqual({ status: "ran", published: 0, retrying: 0, failed: 2, skipped: 0 });
    expect(h.meta.posts).toEqual([]);
    const rows = (await h.posts.list(SLUG)).filter((p) => p.channel !== "google");
    expect(rows.map((p) => [p.status, p.failure])).toEqual([["failed", "not_connected"], ["failed", "not_connected"]]);
    expect((await h.gbp.actions(SLUG)).filter((a) => a.class === "posts")).toEqual([]);
  });
});

describe("queueing while Meta is not wired", () => {
  /** The app's own deps leave `metaWired` unset. */
  async function unwired() {
    const h = await postsHarness();
    const { metaWired: _wired, ...deps } = h.deps as typeof h.deps & { metaWired?: boolean };
    return { h, deps, enqueue: vi.spyOn(h.posts, "enqueue") };
  }

  it("refuses to approve, schedule or retry a Facebook or Instagram post, and leaves it as it was", async () => {
    const { h, deps, enqueue } = await unwired();
    await onProductCreated(SLUG, PRODUCT, deps);
    const meta = (await h.posts.list(SLUG)).filter((p) => p.channel !== "google");
    expect(meta.map((p) => p.channel).sort()).toEqual(["facebook", "instagram"]);
    for (const p of meta) {
      for (const scheduledFor of [null, new Date(h.now().getTime() + 3600_000)]) {
        expect(await ownerApprovePost(SLUG, { postId: p.id, userId: OWNER, scheduledFor }, deps)).toEqual({ ok: false, code: "unavailable" });
      }
      expect((await h.posts.get(SLUG, p.id))?.status).toBe("drafted");
      await h.posts.save({ ...p, status: "failed", failure: "not_connected" });
      expect(await ownerRetryPost(SLUG, { postId: p.id, userId: OWNER }, deps, RETRYABLE_FAILURES)).toEqual({ ok: false, code: "unavailable" });
      expect((await h.posts.get(SLUG, p.id))?.status).toBe("failed");
    }
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("auto-post queues the Google post only, and a Google approval still works", async () => {
    const { h, deps, enqueue } = await unwired();
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, deps);
    expect(await onProductCreated(SLUG, PRODUCT, deps)).toEqual({ kind: "drafted", created: 3, autoApproved: 1 });
    const rows = await h.posts.list(SLUG);
    expect(rows.filter((p) => p.status === "approved").map((p) => p.channel)).toEqual(["google"]);
    expect(enqueue.mock.calls.map((c) => c[1])).toEqual(rows.filter((p) => p.channel === "google").map((p) => p.id));
  });
});

