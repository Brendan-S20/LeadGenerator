import { standaloneCopyFindings } from "@/lib/pipeline/qa";
import type { PackId } from "@/lib/industry/packs";
import { BLOG_BODY_MAX, BLOG_TITLE_MAX, type BlogPost, type BlogStore } from "@/lib/providers/db/blog-posts";
import { isCalendarDate } from "@/lib/providers/db/site-offers";
import { reviewIncentive } from "@/lib/social/post-rules";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * The owner's blog (issue #180). Behind SOCIAL_POSTING_LIVE with the rest of
 * the social work: while it is off, /account/blog answers 404, the site's
 * /blog paths are the ordinary 404, and the sitemap lists no post.
 *
 * The post is the owner's own words. It passes the copy rules the offer
 * banner does (banned phrases, AI tells, the long dash, no rating), because
 * it renders on the business's site beside the generated pages.
 */

export type BlogRefusal = "unavailable" | "title" | "body" | "date" | "photo" | "copy" | "not_found";
export type BlogSaveResult = { readonly ok: true; readonly post: BlogPost; readonly created: boolean } | { readonly ok: false; readonly reason: BlogRefusal };

export interface BlogDeps {
  readonly store: BlogStore | null;
  readonly enabled?: boolean;
  readonly now?: () => Date;
  photoUsable(slug: string, mediaId: string): Promise<boolean>;
  packId?: PackId;
}

export const blogLive = (deps: Pick<BlogDeps, "enabled">, slug: string) => deps.enabled ?? socialOn(slug);

export interface BlogForm {
  readonly id: string | null;
  readonly title: string;
  readonly body: string;
  readonly photoMediaId: string | null;
  readonly publishOn: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Body text with Windows line ends folded and runs of blank lines cut to one. */
export function normalizeBody(body: string): string {
  return body.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function saveBlogPost(slug: string, form: BlogForm, by: string, deps: BlogDeps): Promise<BlogSaveResult> {
  if (!blogLive(deps, slug) || !deps.store) return { ok: false, reason: "unavailable" };
  const title = form.title.replace(/\s+/g, " ").trim();
  const body = normalizeBody(form.body);
  if (title.length < 1 || title.length > BLOG_TITLE_MAX) return { ok: false, reason: "title" };
  if (body.length < 1 || body.length > BLOG_BODY_MAX) return { ok: false, reason: "body" };
  if (!isCalendarDate(form.publishOn)) return { ok: false, reason: "date" };
  if (form.id !== null && !UUID.test(form.id)) return { ok: false, reason: "not_found" };
  if (form.photoMediaId !== null && !(UUID.test(form.photoMediaId) && (await deps.photoUsable(slug, form.photoMediaId)))) return { ok: false, reason: "photo" };
  if (standaloneCopyFindings(`${title}\n${body}`, "blog", deps.packId).length > 0 || reviewIncentive(`${title}\n${body}`)) return { ok: false, reason: "copy" };
  if (form.id !== null && !(await deps.store.get(slug, form.id))) return { ok: false, reason: "not_found" };
  const { post, created } = await deps.store.save(slug, { ...(form.id ? { id: form.id } : {}), title, body, photoMediaId: form.photoMediaId, publishOn: form.publishOn }, by, (deps.now ?? (() => new Date()))());
  return { ok: true, post, created };
}

export async function removeBlogPost(slug: string, id: string, deps: Pick<BlogDeps, "store">): Promise<boolean> {
  if (!deps.store || !UUID.test(id)) return false;
  return deps.store.remove(slug, id);
}

/** The posts the site shows on `today` (the business's own day), newest first. */
export function visibleBlogPosts(posts: readonly BlogPost[], today: string): BlogPost[] {
  return posts.filter((p) => p.publishOn <= today);
}

export const BLOG_PATH = "/blog";
export const blogPostPath = (post: Pick<BlogPost, "slug">) => `${BLOG_PATH}/${post.slug}`;

export type BlogRoute = { readonly kind: "list" } | { readonly kind: "post"; readonly slug: string };

export function blogRouteOf(path: string): BlogRoute | null {
  if (path === BLOG_PATH) return { kind: "list" };
  const m = /^\/blog\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  return m && (m[1] as string).length <= 80 ? { kind: "post", slug: m[1] as string } : null;
}
