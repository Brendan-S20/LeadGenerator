import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultSocialCronDeps, handleSocialPostsCron } from "@/app/api/cron/social-posts/handler";
import { ownerApprovePost } from "./posts";
import { OWNER, PRODUCT, SLUG, postsHarness } from "./posts-testing";
import { runSocialPublishing, STUCK_AFTER_MS } from "./publisher";
import { onProductCreated } from "./triggers";

/** A job left `running`: the run was cut off, or passed it over because its site was not on. */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function leasedGooglePost() {
  const h = await postsHarness({ facebook: false });
  await onProductCreated(SLUG, PRODUCT, h.deps);
  const post = (await h.posts.list(SLUG)).find((p) => p.channel === "google")!;
  expect((await ownerApprovePost(SLUG, { postId: post.id, userId: OWNER, scheduledFor: null }, h.deps)).ok).toBe(true);
  // A run leases it and dies before sending.
  const [job] = await h.posts.claimDue(h.now(), 1);
  expect(job!.status).toBe("running");
  return { h, id: post.id };
}

const job = async (h: Awaited<ReturnType<typeof leasedGooglePost>>["h"]) => (await h.posts.jobs(SLUG))[0]!;
const sends = (h: Awaited<ReturnType<typeof leasedGooglePost>>["h"]) => h.google.writes.filter((w) => w.kind === "createPost").length;

describe("stale publishing jobs", () => {
  it("are picked up again once the lease is old, and post once", async () => {
    const { h, id } = await leasedGooglePost();
    h.advance(STUCK_AFTER_MS - 1000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 0 });
    h.advance(2000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect((await h.posts.get(SLUG, id))!.status).toBe("published");
    expect(await job(h)).toMatchObject({ status: "done", attempts: 2 });
    h.advance(STUCK_AFTER_MS + 1000);
    await runSocialPublishing(h.publisher);
    expect(sends(h)).toBe(1);
  });

  it("do not send again a post that went out before the job was closed", async () => {
    const { h, id } = await leasedGooglePost();
    const post = (await h.posts.get(SLUG, id))!;
    await h.posts.save({ ...post, status: "published", publishedAt: h.now() });
    h.advance(STUCK_AFTER_MS + 1000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ skipped: 1 });
    expect(sends(h)).toBe(0);
    expect((await job(h)).status).toBe("done");
  });

  it("do not resend to Google where a send may have gone out", async () => {
    const { h, id } = await leasedGooglePost();
    const post = (await h.posts.get(SLUG, id))!;
    await h.posts.save({ ...post, sendStartedAt: h.now(), publishKey: `${id}:google:${post.approvedHash}` });
    h.advance(STUCK_AFTER_MS + 1000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1 });
    expect((await h.posts.get(SLUG, id))!.failure).toBe("uncertain");
    expect(sends(h)).toBe(0);
  });

  it("out of tries are closed, and the post shows failed", async () => {
    const { h, id } = await leasedGooglePost();
    for (let i = 1; i < 5; i += 1) {
      await h.posts.retryJob((await job(h)).id, h.now(), "again");
      await h.posts.claimDue(h.now(), 1);
    }
    h.advance(STUCK_AFTER_MS + 1000);
    expect(await runSocialPublishing(h.publisher)).toEqual({ status: "ran", published: 0, retrying: 0, failed: 0, skipped: 0 });
    expect((await job(h)).status).toBe("dead");
    expect(await h.posts.get(SLUG, id)).toMatchObject({ status: "failed", failure: "unavailable" });
    expect(sends(h)).toBe(0);
  });

  it("stay leased while their site is not on", async () => {
    const { h } = await leasedGooglePost();
    h.advance(STUCK_AFTER_MS + 1000);
    const { enabled: _on, ...flagged } = h.publisher;
    vi.stubEnv("SOCIAL_TEST_SITES", "brendan-test-roofing");
    await runSocialPublishing(flagged);
    expect(await job(h)).toMatchObject({ status: "running", attempts: 1 });
  });

  it("are released in postgres only while still running and still old", async () => {
    const calls: { method: string; url: string }[] = [];
    vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
      const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      const stale = method === "GET" && url.includes("/jobs?") && url.includes("locked_at=lt.");
      const row = { id: 7, period: "7d1e2c55-1111-4a2b-9c3d-000000000001", run_after: "2026-11-11T15:00:00+00:00", attempts: 1, max_attempts: 5, status: "running", last_error: null, tenants: { slug: SLUG } };
      return new Response(JSON.stringify(stale ? [row] : method === "PATCH" ? [{ id: 7 }] : []), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_testonly0000000000000000");
    vi.stubEnv("SOCIAL_POSTING_LIVE", "true");
    vi.stubEnv("CRON_SECRET", "s".repeat(32));
    await handleSocialPostsCron(`Bearer ${"s".repeat(32)}`, defaultSocialCronDeps());
    const patch = calls.find((c) => c.method === "PATCH" && c.url.includes("/jobs?"))!;
    for (const filter of ["id=eq.7", "type=eq.social_post", "status=eq.running", "locked_at=lt."]) expect(patch.url).toContain(filter);
  });
});

describe("the posts grant is asked again with the token in hand", () => {
  it("drops a post whose grant was turned off while the token was fetched", async () => {
    const { h } = await leasedGooglePost();
    const create = h.google.createPost.bind(h.google);
    h.google.createPost = async (input, opts) => {
      await h.gbp.revokeGrants(SLUG, ["posts"], h.now());
      return create(input, opts);
    };
    h.advance(STUCK_AFTER_MS + 1000);
    await runSocialPublishing(h.publisher);
    expect(sends(h)).toBe(0);
  });
});
