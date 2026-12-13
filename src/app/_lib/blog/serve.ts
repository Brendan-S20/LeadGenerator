import { loadProspect } from "@/app/_lib/sites/store";
import { dayIn } from "@/app/_lib/site-offers/store";
import { appBlogStore } from "@/app/_lib/social/posts-wiring";
import { canonicalOrigin } from "@/app/_lib/shop/storefront";
import { ownerTimeZone } from "@/lib/geo/us-states";
import type { BlogPost, BlogStore } from "@/lib/providers/db/blog-posts";
import { BLOG_PATH, blogPostPath, blogRouteOf, visibleBlogPosts } from "./blog";
import { blogDocument, blogListPage, blogPostPage, withBlogNavLink } from "./pages";
import { socialAnyOn, socialOn } from "@/app/_lib/test-site/switch";

/**
 * Issue #180: the blog's serve step, between the tenant route and the pure
 * pages. Every answer is "not a blog request" unless SOCIAL_POSTING_LIVE is
 * on, a blog store is wired, and the tenant has at least one post showing
 * today, so /blog is otherwise the ordinary 404. Who may see the page is
 * decided upstream, as for every tenant page.
 */

export interface BlogServeDeps {
  readonly enabled: boolean;
  /** Which sites `enabled` covers; absent, every site. */
  onFor?(slug: string): boolean;
  readonly store: BlogStore | null;
  business(slug: string): Promise<{ name: string; today: string } | null>;
}

export function defaultBlogServeDeps(): BlogServeDeps {
  return {
    enabled: socialAnyOn(),
    onFor: (slug) => socialOn(slug),
    store: appBlogStore(),
    business: async (slug) => {
      const prospect = await loadProspect(slug);
      return prospect ? { name: prospect.facts.displayName, today: dayIn(ownerTimeZone(prospect.facts.region), new Date()) } : null;
    },
  };
}

let override: BlogServeDeps | undefined;
/** Test hook. `undefined` restores the real deps. */
export function setBlogServeDepsForTests(deps: BlogServeDeps | undefined): void {
  override = deps;
}
const depsOf = () => override ?? defaultBlogServeDeps();

async function showing(slug: string, deps: BlogServeDeps): Promise<{ posts: BlogPost[]; name: string } | null> {
  if (!deps.enabled || deps.onFor?.(slug) === false || !deps.store) return null;
  const business = await deps.business(slug);
  if (!business) return null;
  const posts = visibleBlogPosts(await deps.store.list(slug), business.today);
  return posts.length > 0 ? { posts, name: business.name } : null;
}

export type BlogServe = { readonly kind: "page"; readonly html: string } | { readonly kind: "not_found" } | { readonly kind: "error" };

/** `origin` is the canonical origin the caller decided (#185's per-site check); absent, the home page's own. */
export async function serveBlogPage(slug: string, path: string, home: string, deps: BlogServeDeps = depsOf(), canonical?: string): Promise<BlogServe | null> {
  const route = blogRouteOf(path);
  if (route === null) return null;
  let live: Awaited<ReturnType<typeof showing>>;
  try {
    live = await showing(slug, deps);
  } catch {
    return { kind: "error" };
  }
  if (live === null) return null;
  const origin = canonical ?? canonicalOrigin(home);
  if (origin === null) return { kind: "not_found" };
  let page;
  if (route.kind === "list") page = blogListPage(live.name, live.posts);
  else {
    const post = live.posts.find((p) => p.slug === route.slug);
    if (!post) return { kind: "not_found" };
    page = blogPostPage(live.name, origin, post);
  }
  const html = blogDocument(home, page, origin);
  return html === null ? { kind: "not_found" } : { kind: "page", html };
}

/** A stored page as it serves with a blog: the Blog link in the main menu. Unchanged when no post shows, or on a read error. */
export async function serveWithBlog(html: string, slug: string, deps: BlogServeDeps = depsOf()): Promise<string> {
  try {
    return (await showing(slug, deps)) ? withBlogNavLink(html, false) : html;
  } catch {
    return html;
  }
}

/** The blog's paths for the sitemap: the list and each post showing today. Empty when no post shows. */
export async function blogSitemapPaths(slug: string, deps: BlogServeDeps = depsOf()): Promise<string[]> {
  const live = await showing(slug, deps);
  return live ? [BLOG_PATH, ...live.posts.map(blogPostPath)] : [];
}
