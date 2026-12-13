import { selectDataBackend } from "@/app/_lib/data-backend";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { appGbpStore, liveManagerAdapters } from "@/app/_lib/gbp/wiring";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { appCatalogPhotos } from "@/app/_lib/shop/catalog-wiring";
import { usableProductPhoto } from "@/app/_lib/shop/catalog";
import { canonicalOrigin } from "@/app/_lib/shop/storefront";
import { loadProspect, loadProspectVertical, readServedSite } from "@/app/_lib/sites/store";
import { memoryBlogStore, type BlogStore } from "@/lib/providers/db/blog-posts";
import { postgresBlogStore } from "@/lib/providers/db/blog-posts-postgres";
import { memorySocialPostsStore, type SocialPostsStore } from "@/lib/providers/db/social-posts";
import { postgresSocialPostsStore } from "@/lib/providers/db/social-posts-postgres";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import type { PostDeps } from "./posts";
import type { PublisherDeps } from "./publisher";
import { appMetaProvider, appSocialStore } from "./wiring";
import { gbpAnyOn } from "@/app/_lib/test-site/switch";

/**
 * Production wiring for social posts and the blog (issue #180). In postgres
 * mode both stores are the adapters over migration 0065; building one reads
 * nothing, and every screen and job asks the switch before it reads. Files
 * mode gets one in-memory store per process for local runs. The `posts`
 * grant lives in the Business Profile store's consent grants (0046, 0051).
 * A store that cannot be built (no database settings) is null, so the screen
 * shows its unavailable line.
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

function built<T>(make: () => T): T | null {
  try {
    return make();
  } catch {
    return null;
  }
}

export function appSocialPostsStore(): SocialPostsStore | null {
  if (postsOverride !== undefined) return postsOverride;
  if (selectDataBackend() === "postgres") return built(postgresSocialPostsStore);
  const holder = globalThis as Holder;
  holder[POSTS_KEY] ??= memorySocialPostsStore();
  return holder[POSTS_KEY];
}

export function appBlogStore(): BlogStore | null {
  if (blogOverride !== undefined) return blogOverride;
  if (selectDataBackend() === "postgres") return built(postgresBlogStore);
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
  return { posts: appSocialPostsStore(), social: null, gbp: base.gbp, meta: appMetaProvider(), google, key: null, record: base.record, origin: base.origin, ...(base.enabled !== undefined ? { enabled: base.enabled } : {}), ...(base.now ? { now: base.now } : {}) };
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
