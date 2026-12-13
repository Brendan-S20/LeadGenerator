import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ACCOUNT_SIGNED_OUT_LINE } from "@/app/_lib/accounts/copy";
import { pickablePhotos } from "@/app/_lib/shop/catalog";
import { appCatalogPhotos } from "@/app/_lib/shop/catalog-wiring";
import { loadProspect, readServedSite } from "@/app/_lib/sites/store";
import { socialPostingLive } from "@/app/_lib/social/flag";
import { COMPOSER_TITLE } from "@/app/_lib/social/post-copy";
import { composerView } from "@/app/_lib/social/posts";
import { appBlogStore, appPostDeps } from "@/app/_lib/social/posts-wiring";
import { syncBlogDrafts, syncServiceDrafts } from "@/app/_lib/social/triggers";
import { dayIn } from "@/app/_lib/site-offers/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { ACCOUNT_CSS } from "../../view";
import { allowPostingAction, modeAction, postAction, stopPostingAction } from "./actions";
import { ComposerPage, composerMessage } from "./view";
import { socialAnyOn, socialOn } from "@/app/_lib/test-site/switch";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: COMPOSER_TITLE, robots: { index: false, follow: false } };

/**
 * /account/social/posts (issue #180): the owner's post composer. 404 while
 * SOCIAL_POSTING_LIVE is off, before any read. A visit also looks for a
 * service new to the record and a blog post whose day has come
 * (`syncServiceDrafts`, `syncBlogDrafts`), so their drafts are here when the
 * owner arrives.
 */
export default async function SocialPostsPage({ searchParams }: { searchParams: Promise<{ posts?: string; why?: string }> }) {
  if (!socialAnyOn()) notFound();
  const q = await searchParams;
  const session = await currentSession();
  if (!(session ? socialOn(session.slug) : socialPostingLive())) notFound();
  if (!session) {
    return (
      <main className="account np-container-narrow">
        <style>{ACCOUNT_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not signed in</h1>
        <p className="np-body">{ACCOUNT_SIGNED_OUT_LINE}</p>
      </main>
    );
  }
  const deps = appPostDeps();
  const prospect = await loadProspect(session.slug);
  if (prospect) {
    const served = await readServedSite(session.slug).catch(() => null);
    await syncServiceDrafts(session.slug, prospect.facts, served?.pages["/services"] !== undefined, deps);
    const blog = await appBlogStore()?.list(session.slug).catch(() => []);
    if (blog?.length) await syncBlogDrafts(session.slug, blog, dayIn(ownerTimeZone(prospect.facts.region), new Date()), deps);
  }
  const [view, photos] = await Promise.all([composerView(session.slug, deps), pickablePhotos(session.slug, appCatalogPhotos()).catch(() => [])]);
  return (
    <ComposerPage
      view={view}
      photos={photos.map((p) => ({ mediaId: p.mediaId, alt: p.alt }))}
      thumb={(id) => `/account/gallery-photo/${id}`}
      timeZone={ownerTimeZone(prospect?.facts.region)}
      actions={{ post: postAction, mode: modeAction, allow: allowPostingAction, stop: stopPostingAction }}
      message={composerMessage(q.posts, q.why)}
    />
  );
}
