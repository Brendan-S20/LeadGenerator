import type { BlogPost } from "@/lib/providers/db/blog-posts";
import type { CatalogProduct } from "@/lib/providers/db/shop-catalog";
import type { SiteOfferRow } from "@/lib/providers/db";
import type { BusinessFacts } from "@/lib/schemas/site";
import { blogPostPath } from "@/app/_lib/blog/blog";
import { createDrafts, type DraftOutcome, type PostDeps } from "./posts";
import { appPostDeps } from "./posts-wiring";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * The four triggers of issue #180, each one call from the place the owner's
 * change is saved. A trigger never fails the save it follows: an error is
 * logged and the save stands. With SOCIAL_POSTING_LIVE off each returns
 * `disabled` before any read.
 *
 *   blog     a new blog post             links to its page
 *   product  a new product                links to its shop page, first photo
 *   promo    a new or changed offer      links to the home page
 *   service  a service new to the record links to /services, else home
 *            (`syncServiceDrafts`, on each publish and composer visit)
 */

/** The given deps, or the app's, built only once the flag is on, so a save with posting off reads nothing more. */
function depsOr(deps: PostDeps | undefined, slug: string): PostDeps | null {
  if (deps) return deps;
  return socialOn(slug) ? appPostDeps() : null;
}

async function safely(deps: PostDeps | undefined, run: (deps: PostDeps) => Promise<DraftOutcome>, what: string, slug: string): Promise<DraftOutcome | null> {
  try {
    const d = depsOr(deps, slug);
    return d ? await run(d) : { kind: "disabled" };
  } catch {
    console.error(JSON.stringify({ event: "social.trigger.failed", trigger: what, tenantSlug: slug }));
    return null;
  }
}

export function onBlogPostCreated(slug: string, post: BlogPost, deps?: PostDeps): Promise<DraftOutcome | null> {
  return safely(
    deps,
    (d) => createDrafts(slug, { subject: { source: "blog", title: post.title, body: post.body }, sourceId: post.id, path: blogPostPath(post), photoMediaId: post.photoMediaId }, d),
    "blog",
    slug,
  );
}

/** How far back a blog post may still get its first drafts: a post that went live while posting was off or nothing was connected. */
export const BLOG_DRAFT_WINDOW_DAYS = 14;

const daysBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Drafts for each blog post that is live on the site today and went live in
 * the last 14 days. A post dated in the future gets its drafts once its day
 * comes (the composer visit or the next save looks), so no post ever points
 * at a page that is not up yet. The unique draft key means a post drafts
 * once per channel.
 */
export async function syncBlogDrafts(slug: string, posts: readonly BlogPost[], today: string, deps?: PostDeps): Promise<number> {
  const from = daysBefore(today, BLOG_DRAFT_WINDOW_DAYS);
  let created = 0;
  for (const post of posts) {
    if (post.publishOn > today || post.publishOn < from) continue;
    const out = await onBlogPostCreated(slug, post, deps);
    if (out?.kind !== "drafted") return created;
    created += out.created;
  }
  return created;
}

export function onProductCreated(slug: string, product: Pick<CatalogProduct, "id" | "name" | "hidden"> & { readonly photos: readonly { readonly mediaId: string }[] }, deps?: PostDeps): Promise<DraftOutcome | null> {
  // A product saved hidden is not on the site yet, so there is nothing to point a post at.
  if (product.hidden) return Promise.resolve(null);
  return safely(
    deps,
    (d) => createDrafts(slug, { subject: { source: "product", name: product.name }, sourceId: product.id, path: `/shop/p/${product.id}`, photoMediaId: product.photos[0]?.mediaId ?? null }, d),
    "product",
    slug,
  );
}

export function onOfferSaved(slug: string, offer: Pick<SiteOfferRow, "offerText" | "terms" | "endsOn">, deps?: PostDeps): Promise<DraftOutcome | null> {
  return safely(
    deps,
    (d) => createDrafts(slug, { subject: { source: "promo", offerText: offer.offerText, terms: offer.terms ?? "", endsOn: offer.endsOn }, sourceId: "offer", path: "/", photoMediaId: null }, d),
    "promo",
    slug,
  );
}

/** The service's key: its name, lower case, single spaced. Two spellings of one name are one service. */
export const serviceKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120);

/**
 * Drafts for each service new to the confirmed record. The first look at a
 * tenant only records the services it has, so a business that connects its
 * accounts does not get a draft for every service it already offered. Safe
 * to call on every publish: a service seen once never drafts again. Does
 * nothing while posting is off or no account is connected, and then records
 * nothing either, so a service added before the first connect is not lost.
 */
export async function syncServiceDrafts(slug: string, facts: Pick<BusinessFacts, "services">, servicesPage: boolean, deps?: PostDeps): Promise<number> {
  try {
    const d = depsOr(deps, slug);
    const store = d?.posts;
    if (!d || !(d.enabled ?? socialOn(slug)) || !store) return 0;
    const current = facts.services.map((s) => ({ key: serviceKey(s.name), service: s })).filter((s) => s.key.length > 0);
    const known = await store.knownServices(slug);
    if (known === null) {
      await store.setKnownServices(slug, current.map((s) => s.key));
      return 0;
    }
    const seen = new Set(known);
    let created = 0;
    for (const { key, service } of current) {
      if (seen.has(key)) continue;
      const out = await createDrafts(slug, { subject: { source: "service", name: service.name.trim(), description: service.description?.trim() || null }, sourceId: key, path: servicesPage ? "/services" : "/", photoMediaId: null }, d);
      if (out.kind !== "drafted") return created;
      created += out.created;
      seen.add(key);
    }
    await store.setKnownServices(slug, [...seen]);
    return created;
  } catch {
    console.error(JSON.stringify({ event: "social.trigger.failed", trigger: "service", tenantSlug: slug }));
    return 0;
  }
}
