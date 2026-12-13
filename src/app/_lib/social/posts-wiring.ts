import { selectDataBackend } from "@/app/_lib/data-backend";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { appCatalogPhotos } from "@/app/_lib/shop/catalog-wiring";
import { usableProductPhoto } from "@/app/_lib/shop/catalog";
import { canonicalOrigin } from "@/app/_lib/shop/storefront";
import { loadProspect, loadProspectVertical, readServedSite } from "@/app/_lib/sites/store";
import { memoryBlogStore, type BlogStore } from "@/lib/providers/db/blog-posts";
import { memorySocialPostsStore, type SocialPostsStore } from "@/lib/providers/db/social-posts";
import { postgresSocialPostsStore } from "@/lib/providers/db/social-posts-postgres";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import type { PostDeps } from "./posts";
import type { PublisherDeps } from "./publisher";
import { appMetaProvider, appSocialStore } from "./wiring";
import { gbpAnyOn, socialAnyOn } from "@/app/_lib/test-site/switch";

/**
 * Production wiring for social posts and the blog (issue #180). Both stores
 * are null in postgres mode outside the publishing job, which alone uses the
 * posts adapter over migration 0065 (issue #676); files mode gets one
 * in-memory store per process for local runs. The `posts` grant lives in
 * the Business Profile store's consent grants, which is null until 0046 and
 * 0051 are applied, so every post refuses until then besides the flag.
 *
 * The Google poster is the manager account's adapter, built only while
 * GBP_ENABLED is on, which it is not, or a test site is switched on (#675).
 */

const POSTS_KEY = Symbol.for("customerready.social.posts");
const BLOG_KEY = Symbol.for("customerready.blog");
type Holder = { [POSTS_KEY]?: SocialPostsStore; [BLOG_KEY]?: BlogStore };

let postsOverride: SocialPostsStore | null | undefined;
let blogOverride: BlogStore | null | undefined;
let gbpOverride: GbpStore | null | undefined;
let depsOverride: Partial<PostDeps> | undefined;

export function appSocialPostsStore(): SocialPostsStore | null {
  if (postsOverride !== undefined) return postsOverride;
  if (selectDataBackend() === "postgres") return null;
  const holder = globalThis as Holder;
  holder[POSTS_KEY] ??= memorySocialPostsStore();
  return holder[POSTS_KEY];
}

export function appBlogStore(): BlogStore | null {
  if (blogOverride !== undefined) return blogOverride;
  if (selectDataBackend() === "postgres") return null;
  const holder = globalThis as Holder;
  holder[BLOG_KEY] ??= memoryBlogStore();
  return holder[BLOG_KEY];
}

function appConsentStore(): GbpStore | null {
  return gbpOverride !== undefined ? gbpOverride : appGbpStore();
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

export async function siteOriginOf(slug: string): Promise<string | null> {
  const home = (await readServedSite(slug))?.pages["/"];
  return home ? canonicalOrigin(home) : null;
}

export function appPostDeps(): PostDeps {
  return {
    posts: appSocialPostsStore(),
    social: appSocialStore(),
    gbp: appConsentStore(),
    googleEnabled: GBP_ENABLED,
    async record(slug) {
      const [prospect, vertical] = await Promise.all([loadProspect(slug), loadProspectVertical(slug)]);
      return prospect ? { facts: prospect.facts, ...(isPackId(vertical) ? { packId: vertical } : {}) } : null;
    },
    origin: siteOriginOf,
    photoUsable: (slug, mediaId) => usableProductPhoto(slug, mediaId, appCatalogPhotos()),
    ...depsOverride,
  };
}

/** The job's posts store. In postgres mode it is built only while posting is on, so a run with posting off reads nothing. */
function jobPostsStore(): SocialPostsStore | null {
  const shared = appSocialPostsStore();
  if (shared || postsOverride !== undefined || !socialAnyOn()) return shared;
  try {
    return postgresSocialPostsStore();
  } catch {
    return null;
  }
}

/**
 * The publishing job's deps: Google only (issue #676). No social store and no
 * sealing key, so a Facebook or Instagram job fails as `not_connected` with
 * no call to Meta.
 */
export function appPublisherDeps(): PublisherDeps {
  const base = appPostDeps();
  let google: PublisherDeps["google"] = null;
  if (gbpAnyOn()) {
    try {
      google = liveManagerAdapters().gbp;
    } catch {
      google = null;
    }
  }
  return { posts: jobPostsStore(), social: null, gbp: base.gbp, meta: appMetaProvider(), google, key: null, record: base.record, origin: base.origin, ...(base.enabled !== undefined ? { enabled: base.enabled } : {}), ...(base.now ? { now: base.now } : {}) };
}

/** Test hooks. `undefined` restores the real value; null stands for "not wired". */
export function setSocialPostsStoreForTests(store: SocialPostsStore | null | undefined): void {
  postsOverride = store;
}
export function setBlogStoreForTests(store: BlogStore | null | undefined): void {
  blogOverride = store;
}
export function setPostsConsentStoreForTests(store: GbpStore | null | undefined): void {
  gbpOverride = store;
}
export function setPostDepsForTests(deps: Partial<PostDeps> | undefined): void {
  depsOverride = deps;
}
