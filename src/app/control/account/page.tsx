import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { canceledSiteLine, exportProfileSentence, exportSiteSentence } from "@/app/_lib/accounts/notices";
import { canceledSiteOf, PAUSE_UNKNOWN, pauseOf, profileManagerAccessOf, tenantDomainOf } from "@/app/_lib/accounts/tenant-state";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { cancelAction, chooseTierAction } from "./actions";
import { type AccountDisplayState, type AccountStatusView } from "./status";
import { ACCOUNT_CSS, AccountView, errorMessage } from "./view";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

/**
 * /account. The owner's site, subscription state, tier, next renewal
 * (synthetic), a cancel button, and receipts. Publish semantics are stated
 * honestly: a paid site stays at the private share-token link, noindex, and
 * the published panel says exactly that (INV-28 ruling 2026-09-27, sprint gg,
 * item 3), only when there is a link to point at. No stronger claim than
 * that appears anywhere on this page.
 */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; canceled?: string }>;
}) {
  const q = await searchParams;
  const session = await currentSession();

  if (!session) {
    return (
      <main className="account np-container-narrow">
        <style>{ACCOUNT_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not signed in</h1>
        <p className="np-body">Use the link from your claim email, or claim your site again to get a fresh one.</p>
        {errorMessage(q.error)}
      </main>
    );
  }

  const prospect = await loadProspect(session.slug);
  const subscription = await loadSubscription(session.slug);
  const businessName = prospect?.facts.displayName ?? session.slug;
  const previewLink = await safePreviewLink(session.slug);
  // Only an active plan can be paused (an operator pause, slice 6d). The read
  // is the provider's; a failed read is "unknown", and the page then claims
  // neither paused nor active (see `pauseOf`).
  const pause = subscription.state === "active" ? await pauseOf(session.slug) : null;
  const displayState: AccountDisplayState = pause === PAUSE_UNKNOWN ? "unknown" : pause ? "paused" : subscription.state;
  const statusView = await statusViewFor(session.slug, displayState);

  return (
    <AccountView
      businessName={businessName}
      email={session.email}
      subscription={subscription}
      previewLink={previewLink}
      hideRenewal={pause !== null}
      statusView={statusView}
      query={q}
      cancelAction={cancelAction}
      chooseTierAction={chooseTierAction}
    />
  );
}

/**
 * What the status card says for this tenant. The canceled branch reads the
 * tenant's own records: the site line from what the platform does to a
 * canceled site, the profile sentence only with manager access, and the site
 * sentence from the domain record (INV-26 ruling 2026-09-27).
 */
async function statusViewFor(slug: string, state: AccountDisplayState): Promise<AccountStatusView> {
  if (state !== "canceled") return { state, canceledSiteLine: null, exportProfile: null, exportSite: null };
  const [site, managerAccess, domain] = await Promise.all([canceledSiteOf(slug), profileManagerAccessOf(slug), tenantDomainOf(slug)]);
  return {
    state,
    canceledSiteLine: canceledSiteLine(site),
    exportProfile: exportProfileSentence(managerAccess),
    exportSite: exportSiteSentence(domain),
  };
}

async function safePreviewLink(slug: string): Promise<string | null> {
  try {
    const token = await mintPreviewToken(slug);
    return `https://${slug}.${TENANT_ROOT}/?k=${token}`;
  } catch {
    // PREVIEW_SHARE_SECRET unset in this environment. Not fatal to the
    // account page, just nothing to link to yet.
    return null;
  }
}
