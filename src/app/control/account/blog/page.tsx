import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { pickablePhotos } from "@/app/_lib/shop/catalog";
import { appCatalogPhotos } from "@/app/_lib/shop/catalog-wiring";
import { dayIn } from "@/app/_lib/site-offers/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { BLOG_TITLE } from "@/app/_lib/social/post-copy";
import { appBlogStore } from "@/app/_lib/social/posts-wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { removeBlogAction, saveBlogAction } from "./actions";
import { BlogEditorPage, blogMessage, type BlogEditorView } from "./view";
import { socialAnyOn, socialOn } from "@/app/_lib/test-site/switch";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: BLOG_TITLE, robots: { index: false, follow: false } };

/** /account/blog (issue #180). 404 while SOCIAL_POSTING_LIVE is off, before any read, and for a visitor who is not signed in. */
export default async function AccountBlogPage({ searchParams }: { searchParams: Promise<{ blog?: string; edit?: string }> }) {
  if (!socialAnyOn()) notFound();
  const session = await currentSession();
  if (!session || !socialOn(session.slug)) notFound();
  const q = await searchParams;
  const store = appBlogStore();
  let view: BlogEditorView = { kind: "unavailable" };
  if (store) {
    const prospect = await loadProspect(session.slug);
    const posts = await store.list(session.slug);
    const editing = q.edit ? (posts.find((p) => p.id === q.edit) ?? null) : null;
    view = { kind: "ready", posts, editing, today: dayIn(ownerTimeZone(prospect?.facts.region), new Date()) };
  }
  const photos = await pickablePhotos(session.slug, appCatalogPhotos()).catch(() => []);
  return <BlogEditorPage view={view} photos={photos.map((p) => ({ mediaId: p.mediaId, alt: p.alt }))} saveAction={saveBlogAction} removeAction={removeBlogAction} message={blogMessage(q.blog)} />;
}
