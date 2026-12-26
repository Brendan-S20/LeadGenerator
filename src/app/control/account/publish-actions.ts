"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ownerApproveListing, ownerPublish } from "@/app/_lib/publish/review";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect, readServedSite } from "@/app/_lib/sites/store";
import { syncServiceDrafts } from "@/app/_lib/social/triggers";

/**
 * The review step's "Confirm and publish" (ADR-0034). The slug, the account
 * id and the address are the session's, never the form's; the form carries
 * only the box. Back to /account with the outcome's code, which the page
 * turns into one line (`PUBLISH_LINES`).
 */
export async function publishAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  refuseSampleTenant(session.slug, "publish");
  const code = await ownerPublish(session.slug, { accountId: session.accountId, email: session.email }, formData.get("reviewed") === "yes");
  // Issue #180: a service new to the published record gets a draft social post. Never fails the publish.
  if (code === "live") {
    try {
      const [prospect, served] = await Promise.all([loadProspect(session.slug), readServedSite(session.slug)]);
      if (prospect) await syncServiceDrafts(session.slug, prospect.facts, served?.pages["/services"] !== undefined);
    } catch {
      // The publish stands; the composer's next visit looks again.
    }
  }
  redirect(`/account?publish=${code}#publish` as Parameters<typeof redirect>[0]);
}

/** Issue #41: "Approve my site" on a site that is already public. The same session-only identity as the publish. */
export async function approveListingAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  refuseSampleTenant(session.slug, "publish");
  const code = await ownerApproveListing(session.slug, { accountId: session.accountId, email: session.email }, formData.get("reviewed") === "yes");
  redirect(`/account?publish=${code}#publish` as Parameters<typeof redirect>[0]);
}
