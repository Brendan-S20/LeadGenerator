/**
 * Test support for social posts (issue #180). No application file imports
 * it. A tenant connected to Google (the manager model fakes) and to a
 * Facebook Page with Instagram (the Meta fake), a memory posts store (or one
 * passed in), and a clock the test moves. Nothing here reaches Meta or Google: the fakes hold
 * every post in memory.
 */
import { connectedManager, SLUG } from "@/app/_lib/gbp/testing";
import { memorySocialStore } from "@/lib/providers/db/social-connections";
import { memorySocialPostsStore, type SocialPostsStore } from "@/lib/providers/db/social-posts";
import { fakeMetaProvider } from "@/lib/providers/meta";
import { BusinessFacts } from "@/lib/schemas/site";
import { finishSocialConnect } from "./connect";
import { POSTS_CONSENT_EVIDENCE } from "./post-copy";
import type { PostDeps } from "./posts";
import type { PublisherDeps } from "./publisher";

export { SLUG };
export const ORIGIN = "https://woodward-plumbing.customerready.app";
export const KEY = Buffer.alloc(32, 7);
export const OWNER = "acct_owner_1";
export const PHOTO = "5b0c3f0e-8f3e-4c55-9a51-0d3c1c1f7a01";
export const PAGE = { pageId: "100200300400500", name: "Woodward Plumbing", instagram: { id: "17841400000000001", username: "woodwardplumbing" } };

export const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000ab",
  legalName: "Woodward Plumbing LLC",
  displayName: "Woodward Plumbing",
  phone: "(313) 555-0142",
  city: "Detroit",
  region: "MI",
  services: [{ name: "Drain cleaning" }, { name: "Water heater repair" }],
});

/** `posts` swaps in another store (the postgres adapter on scratch, social-posts.pg.test.ts); the default is a memory store. */
export async function postsHarness(opts: { instagram?: boolean; google?: boolean; facebook?: boolean; consent?: boolean; posts?: SocialPostsStore } = {}) {
  let now = new Date("2026-11-11T15:00:00Z");
  const clock = () => now;
  const { store: gbp, gbp: google } = await connectedManager({ now });
  const social = memorySocialStore();
  const meta = fakeMetaProvider({ pages: [{ ...PAGE, instagram: opts.instagram === false ? null : PAGE.instagram }] });
  if (opts.facebook !== false) {
    const done = await finishSocialConnect({ tenantSlug: SLUG, code: "code-1", origin: "https://customerready.app" }, { store: social, meta, key: KEY, enabled: true, log: () => {}, now: clock });
    if (!done.ok) throw new Error(`connect failed: ${done.reason}`);
  }
  if (opts.consent !== false) await gbp.grant({ tenantSlug: SLUG, class: "posts", grantedBy: OWNER, grantedAt: now, method: "portal_toggle", evidence: POSTS_CONSENT_EVIDENCE });
  const posts = opts.posts ?? memorySocialPostsStore();
  const deps: PostDeps = {
    posts,
    social,
    gbp,
    googleEnabled: opts.google !== false,
    enabled: true,
    metaWired: true,
    postNoticeReady: async () => true,
    now: clock,
    record: async () => ({ facts: FACTS }),
    origin: async () => ORIGIN,
    photoUsable: async (_slug, id) => id === PHOTO,
    allowDraftCopy: true,
  };
  const publisher: PublisherDeps = { posts, social, gbp, meta, google, key: KEY, enabled: true, now: clock, record: deps.record, origin: deps.origin, postNoticeReady: async () => true, alert: () => {} };
  return {
    deps,
    publisher,
    posts,
    social,
    gbp,
    meta,
    google,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    now: clock,
  };
}

export const PRODUCT = { id: "7d1e2c55-1111-4a2b-9c3d-000000000001", name: "Drain snake rental", photos: [{ mediaId: PHOTO }], hidden: false } as const;
