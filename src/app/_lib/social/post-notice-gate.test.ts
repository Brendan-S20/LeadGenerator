import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ownerApprovePost } from "./posts";
import { onProductCreated } from "./triggers";
import { postsHarness, OWNER, PRODUCT, SLUG } from "./posts-testing";
import { runSocialPublishing } from "./publisher";

/** INV-2: no post goes out, on any channel, while there is no approved 48-hour notice for one. */

describe("a post behind the owner-notice gate", () => {
  it("is not sent on any channel: each goes back to the owner as a draft and ops is told", async () => {
    const h = await postsHarness();
    const alert = vi.fn();
    const createPost = vi.spyOn(h.google, "createPost");
    await onProductCreated(SLUG, PRODUCT, h.deps);
    for (const p of await h.posts.list(SLUG)) await ownerApprovePost(SLUG, { postId: p.id, userId: OWNER, scheduledFor: null }, h.deps);
    const out = await runSocialPublishing({ ...h.publisher, postNoticeReady: undefined, alert });
    expect(out).toMatchObject({ published: 0, failed: 0, skipped: 3 });
    expect(createPost).not.toHaveBeenCalled();
    expect(h.meta.posts).toEqual([]);
    for (const p of await h.posts.list(SLUG)) {
      expect(p.status).toBe("drafted");
      expect(p.approvedBy).toBeFalsy();
    }
    expect(JSON.stringify(alert.mock.calls)).toContain("social.post.held_no_notice");
  });

  it("is opened by no application file passing its own answer", () => {
    const src = join(process.cwd(), "src");
    const offenders = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|testing/.test(f))
      .filter((f) => !f.endsWith(join("social", "publisher.ts")))
      .filter((f) => /postNoticeReady\b(?!\?| \?\?)/.test(readFileSync(join(src, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
