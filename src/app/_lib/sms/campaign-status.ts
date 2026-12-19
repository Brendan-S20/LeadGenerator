import { refreshCampaignStatus, type RegistrationDeps } from "./register";

/**
 * Issue #12: the daily read of each open client's campaign review. A client's
 * registration sits at `campaign_pending` until the carriers answer, and only
 * `approved` lets a text send, so something has to read the answer and record
 * it. This reads only; `refreshCampaignStatus` never submits or resubmits (each
 * resubmit costs $15). The cron `/api/cron/sms-campaign-status` calls it and it
 * does nothing while texting is off. The Twilio registration adapter refuses
 * every call in this build, so even with the flag on nothing is read.
 */

export interface CampaignStatusRun {
  readonly approved: string[];
  readonly rejected: string[];
  readonly pending: string[];
  /** The read failed; a rerun tries again. */
  readonly failed: string[];
}

/** One tenant failing never stops the rest. A tenant not waiting on a campaign is skipped without a provider call. */
export async function runCampaignStatusRefresh(slugs: readonly string[], deps: Pick<RegistrationDeps, "sms" | "provider" | "live" | "now">): Promise<CampaignStatusRun> {
  const run: CampaignStatusRun = { approved: [], rejected: [], pending: [], failed: [] };
  if (!deps.live) return run;
  for (const slug of slugs) {
    try {
      const outcome = await refreshCampaignStatus(slug, deps);
      if (outcome === "approved") run.approved.push(slug);
      else if (outcome === "rejected") run.rejected.push(slug);
      else if (outcome === "pending") run.pending.push(slug);
    } catch {
      run.failed.push(slug);
    }
  }
  return run;
}
