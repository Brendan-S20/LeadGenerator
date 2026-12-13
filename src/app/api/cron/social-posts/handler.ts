import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { runSocialPublishing, type PublishRunOutcome } from "@/app/_lib/social/publisher";
import { appPublisherDeps } from "@/app/_lib/social/posts-wiring";

/**
 * `GET /api/cron/social-posts` (issue #180): one run of the social
 * publishing job, posting the approved posts that are due. The bearer secret
 * first; CRON_SECRET unset refuses everything with the shared 404. With
 * SOCIAL_POSTING_LIVE off and no test site switched on (issue #675) it
 * answers `disabled` and reads nothing. The body
 * is a status word and counts, never a slug or a post's text.
 *
 * Posts to Google only: the job's wiring holds no Facebook or Instagram
 * connection (issue #676). The change notice the `action_log` rows drive is
 * still a draft, and nothing sends it.
 *
 * Not in vercel.json yet: the schedule (every 15 minutes) is added in the
 * commit that turns SOCIAL_POSTING_LIVE on.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export interface SocialCronDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<PublishRunOutcome>;
}

export function defaultSocialCronDeps(): SocialCronDeps {
  return { env: process.env, run: () => runSocialPublishing(appPublisherDeps()) };
}

export async function handleSocialPostsCron(authorization: string | null, deps: SocialCronDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), { status: 404, headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" } });
  }
  let outcome: PublishRunOutcome;
  try {
    outcome = await deps.run();
  } catch {
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
  const bad = outcome.status === "not_configured" || (outcome.status === "ran" && outcome.failed > 0);
  return Response.json(outcome, { status: bad ? 500 : 200, headers: NO_STORE });
}
