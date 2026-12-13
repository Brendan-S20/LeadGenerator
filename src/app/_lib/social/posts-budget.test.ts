import { describe, expect, it } from "vitest";
import { maxDuration } from "@/app/api/cron/social-posts/route";
import { ownerApprovePost } from "./posts";
import { OWNER, PRODUCT, SLUG, postsHarness } from "./posts-testing";
import { PUBLISH_RUN_BUDGET_MS, runSocialPublishing } from "./publisher";
import { onProductCreated } from "./triggers";

/** The publishing run's time budget: a job it cannot reach is never leased. */

async function twoDueGooglePosts() {
  const h = await postsHarness({ facebook: false });
  await onProductCreated(SLUG, PRODUCT, h.deps);
  await onProductCreated(SLUG, { ...PRODUCT, id: "7d1e2c55-1111-4a2b-9c3d-000000000002", name: "Pipe inspection camera" }, h.deps);
  for (const p of await h.posts.list(SLUG)) {
    if (p.channel === "google") expect((await ownerApprovePost(SLUG, { postId: p.id, userId: OWNER, scheduledFor: null }, h.deps)).ok).toBe(true);
  }
  return h;
}

const states = async (h: Awaited<ReturnType<typeof twoDueGooglePosts>>) => (await h.posts.jobs(SLUG)).map((j) => [j.status, j.attempts]).sort();

describe("the publishing run's time budget", () => {
  it("leases nothing more once it is spent, and the next run takes the rest", async () => {
    const h = await twoDueGooglePosts();
    let ms = 0;
    const slow = {
      ...h.publisher,
      clock: () => ms,
      google: {
        createPost: async (input: Parameters<typeof h.google.createPost>[0]) => {
          ms += PUBLISH_RUN_BUDGET_MS;
          return h.google.createPost(input);
        },
      },
    };

    expect(await runSocialPublishing(slow)).toEqual({ status: "ran", published: 1, retrying: 0, failed: 0, skipped: 0 });
    expect(await states(h)).toEqual([["done", 1], ["pending", 0]]);

    expect(await runSocialPublishing(slow)).toEqual({ status: "ran", published: 1, retrying: 0, failed: 0, skipped: 0 });
    expect(await states(h)).toEqual([["done", 1], ["done", 1]]);
  });

  it("still publishes every due post when there is time, up to the batch", async () => {
    const h = await twoDueGooglePosts();
    expect(await runSocialPublishing({ ...h.publisher, batch: 1 })).toMatchObject({ published: 1 });
    expect(await states(h)).toEqual([["done", 1], ["pending", 0]]);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
  });

  it("fits inside the route's time limit", () => {
    expect(PUBLISH_RUN_BUDGET_MS).toBeLessThan(maxDuration * 1000);
  });
});
