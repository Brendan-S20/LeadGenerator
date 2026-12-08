import { watchedReplyTo } from "@/app/_lib/photos/email";
import { accountAddress, promoteDepsFor, siteLinkFor } from "@/app/_lib/photos/wiring";
import { livePublishDeps } from "@/app/_lib/publish/republish";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import { tenantClaimed } from "./claimed";
import { promoteFactDraft, type DraftPromoteDeps, type DraftPromoteOutcome } from "./fact-draft";
import { loadProspect, promoteServedSite, readFactDraft, readServedSite } from "./store";

/**
 * The draft promote's dependencies for this process (ADR-0041): the store
 * facade, the photo promote's reads for carried owner photos, and the G1
 * notice's sender and link, the same ones the operator regenerate uses.
 */
export function defaultDraftPromoteDeps(env: Readonly<Record<string, string | undefined>> = process.env): DraftPromoteDeps {
  return {
    prospect: (slug) => loadProspect(slug),
    readServed: (slug) => readServedSite(slug),
    readDraft: (slug) => readFactDraft(slug),
    promote: (slug, args) => promoteServedSite(slug, args),
    claimed: tenantClaimed,
    recipient: accountAddress,
    siteLink: siteLinkFor,
    email: transactionalEmailFromEnv(env),
    replyTo: watchedReplyTo(env),
    ownerPhotos: () => promoteDepsFor(undefined, env),
    // Issue #520: a live site publishes the confirmed draft with the swap.
    livePublish: livePublishDeps(),
  };
}

export function promoteFactDraftNow(slug: string): Promise<DraftPromoteOutcome> {
  return promoteFactDraft(slug, defaultDraftPromoteDeps());
}
