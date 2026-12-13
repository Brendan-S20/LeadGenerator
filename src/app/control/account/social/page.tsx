import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ACCOUNT_SIGNED_OUT_LINE } from "@/app/_lib/accounts/copy";
import { refreshSocialStatus } from "@/app/_lib/social/connect";
import { SOCIAL_TITLE } from "@/app/_lib/social/copy";
import { socialPostingLive } from "@/app/_lib/social/flag";
import { ownerSocialView } from "@/app/_lib/social/views";
import { appSocialDeps, appSocialStore } from "@/app/_lib/social/wiring";
import { ACCOUNT_CSS } from "../view";
import { chooseSocialPageAction, connectSocialAction, disconnectSocialAction } from "./actions";
import { SocialAccountsView, socialMessage } from "./view";
import { socialAnyOn, socialOn } from "@/app/_lib/test-site/switch";

/** robots.txt already keeps /account out of search; a page-specific title, as /account has. */
export const metadata: Metadata = { title: SOCIAL_TITLE };

/**
 * /account/social (issue #179): the owner's connected Facebook Page and
 * Instagram account. 404 while SOCIAL_POSTING_LIVE is off, before any read.
 * On a connected account the page re-checks the stored token at most once
 * an hour, so a permission the owner removed at Facebook shows as
 * "reconnect needed" here; a failed check changes nothing.
 */
export default async function SocialAccountsPage({ searchParams }: { searchParams: Promise<{ social?: string }> }) {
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
  try {
    await refreshSocialStatus(session.slug, appSocialDeps());
  } catch {
    // A check that could not run leaves the stored status in place.
  }
  const view = await ownerSocialView(session.slug, { store: appSocialStore() });
  return <SocialAccountsView view={view} connectAction={connectSocialAction} chooseAction={chooseSocialPageAction} disconnectAction={disconnectSocialAction} message={socialMessage(q.social)} />;
}
