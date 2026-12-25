import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ownerApprovePost } from "./posts";
import { onProductCreated } from "./triggers";
import { postsHarness, OWNER, PRODUCT, SLUG } from "./posts-testing";
import { runSocialPublishing } from "./publisher";

/** INV-2: no Google post goes out while there is no approved 48-hour notice for one. */

describe("a Google post behind the owner-notice gate", () => {
  it("is not sent: it goes back to the owner as a draft, ops is told, and the other channels post", async () => {
    const h = await postsHarness();
    const alert = vi.fn();
    const createPost = vi.spyOn(h.google, "createPost");
    await onProductCreated(SLUG, PRODUCT, h.deps);
    for (const p of await h.posts.list(SLUG)) await ownerApprovePost(SLUG, { postId: p.id, userId: OWNER, scheduledFor: null }, h.deps);
    const out = await runSocialPublishing({ ...h.publisher, postNoticeReady: undefined, alert });
    expect(out).toMatchObject({ published: 2, failed: 0, skipped: 1 });
    expect(createPost).not.toHaveBeenCalled();
    const google = (await h.posts.list(SLUG)).find((p) => p.channel === "google")!;
    expect(google.status).toBe("drafted");
    expect(google.approvedBy).toBeFalsy();
    expect(JSON.stringify(alert.mock.calls)).toContain("social.post.held_no_notice");
  });

  it("is opened by no application file passing its own answer", () => {
    const src = join(process.cwd(), "src");
    const offenders = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|testing/.test(f))
      .filter((f) => !f.endsWith(join("social", "publisher.ts")))
      .filter((f) => /postNoticeReady/.test(readFileSync(join(src, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
