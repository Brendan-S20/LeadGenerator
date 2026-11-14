import { ConsentError, ConsentRecordError, withConsent } from "@/lib/consent";
import { consentStoreOf } from "@/app/_lib/gbp/sync";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { GbpError } from "@/lib/providers/gbp";
import type { GbpProvider } from "@/lib/providers/types";
import { isMetaError, openPageToken, type MetaProvider, type MetaPublished } from "@/lib/providers/meta";
import { socialStatusOf, type SocialStore } from "@/lib/providers/db/social-connections";
import type { ClaimedSocialPostJob, SocialPostsStore } from "@/lib/providers/db/social-posts";
import { claimPost, markPostFailed, markPostPublished, postDue, publishKeyOf, PostStateError, sendMayHaveGone, type PostFailure, type SocialPost } from "@/lib/social/post-state";
import { postsConsentLive, unapproved, type PostDeps } from "./posts";
import { socialPostingLive } from "./flag";

/**
 * The publishing job (issue #180) on the Postgres job queue (ADR-0006): the
 * cron route leases due `social_post` jobs, and each one posts one approved
 * post to its channel. Order, for every post:
 *
 *   1. `claimPost` refuses anything not approved, changed since approval, or
 *      no longer passing every check. No outside call.
 *   2. The channel must still be connected.
 *   3. `withConsent` refuses without a live `posts` grant (INV-1) and writes
 *      the `action_log` row that drives the 48-hour notice (INV-2).
 *   4. Only then is the post marked posted, with the channel's id and link.
 *
 * A throttle or an outage is tried again later, with backoff, up to the
 * job's attempts; then the post shows failed with the reason and a retry
 * button. A token Meta no longer accepts marks the connection "reconnect
 * needed" and fails the post at once. A post that went out but whose
 * `action_log` row did not save is failed as `unrecorded`, never retried,
 * and raised to the operator.
 *
 * Nothing here runs while SOCIAL_POSTING_LIVE is off. Tests pass fakes for
 * Meta and Google; nothing reaches either.
 */

export interface PublisherDeps extends Pick<PostDeps, "record" | "origin" | "now" | "enabled"> {
  readonly posts: SocialPostsStore | null;
  readonly social: SocialStore | null;
  readonly gbp: GbpStore | null;
  readonly meta: MetaProvider;
  /** The Business Profile poster, or null while GBP_ENABLED is off. */
  readonly google: Pick<GbpProvider, "createPost"> | null;
  /** The Page token sealing key, or null while unset. */
  readonly key: Buffer | null;
  readonly batch?: number;
  readonly alert?: (line: Record<string, string>) => void;
}

export type PublishRunOutcome =
  | { readonly status: "disabled" | "not_configured" }
  | { readonly status: "ran"; readonly published: number; readonly retrying: number; readonly failed: number; readonly skipped: number };

/** Backoff after the nth failed attempt: 2, 8, 32, 128 minutes. */
export function retryDelayMs(attempt: number): number {
  return 2 * 60_000 * 4 ** Math.max(0, attempt - 1);
}

/** The photo's public address on the business's own site, which Meta and Google fetch. */
export function photoUrlOf(origin: string, mediaId: string): string {
  return `${origin.replace(/\/+$/, "")}/_media/${mediaId}/1280.webp`;
}

class ChannelError extends Error {
  constructor(
    readonly failure: PostFailure,
    readonly retryable: boolean,
  ) {
    super(failure);
  }
}

/**
 * The posting mode moved off the switch that auto-approved the post, seen by
 * the re-check right before the send (compliance ruling on PR #217, ADR-0062
 * N2). Never a channel error: it must not map to a retry.
 */
class ModeSwitchedError extends Error {
  constructor() {
    super("mode_switched");
  }
}

function channelErrorOf(error: unknown): ChannelError {
  if (error instanceof ChannelError) return error;
  if (error instanceof ConsentError) return new ChannelError("no_consent", false);
  const kind = isMetaError(error) ? error.kind : error instanceof GbpError ? error.kind : null;
  if (kind === "unauthorized") return new ChannelError("reconnect_needed", false);
  if (kind === "rate_limited") return new ChannelError("rate_limited", true);
  if (kind === "unavailable") return new ChannelError("unavailable", true);
  if (kind === "no_consent") return new ChannelError("no_consent", false);
  if (kind === "invalid_request" || kind === "bad_response" || kind === "not_found") return new ChannelError("rejected", false);
  return new ChannelError("unavailable", true);
}

/** A post in `publishing` longer than this belongs to a run that died mid-send. */
export const STUCK_AFTER_MS = 15 * 60_000;

/** The channel's answer to "is this post already up?": the post, no, or a channel that cannot be asked (Google). */
type Lookup = MetaPublished | null | "unsupported";

/**
 * Sends the post, or with `mode` "find", looks for it on the channel
 * instead: Meta takes no idempotency key, so a retry after a send whose
 * answer was lost asks first and posts only when the post is not there.
 */
async function postToChannel(post: SocialPost, grantId: string, deps: PublisherDeps, origin: string | null): Promise<MetaPublished>;
async function postToChannel(post: SocialPost, grantId: string, deps: PublisherDeps, origin: string | null, mode: "find"): Promise<Lookup>;
async function postToChannel(post: SocialPost, grantId: string, deps: PublisherDeps, origin: string | null, mode: "send" | "find" = "send"): Promise<Lookup> {
  const photoUrl = post.photoMediaId && origin ? photoUrlOf(origin, post.photoMediaId) : undefined;
  if (post.channel === "google") {
    // The Business Profile API answers no lookup we can match on; an uncertain Google send is never retried on its own.
    if (mode === "find") return "unsupported";
    if (!deps.google || !deps.gbp) throw new ChannelError("not_connected", false);
    const connection = (await deps.gbp.connections(post.tenantSlug)).find((c) => !c.revokedAt);
    if (!connection) throw new ChannelError("not_connected", false);
    const out = await deps.google.createPost({
      ref: connection.ref,
      body: post.text,
      consentGrantId: grantId,
      ...(photoUrl ? { photoUrl } : {}),
      ...(post.linkUrl ? { callToAction: { actionType: post.source === "product" ? "SHOP" : "LEARN_MORE", url: post.linkUrl } } : {}),
    });
    return { id: out.name, url: null };
  }
  if (!deps.social || !deps.key) throw new ChannelError("not_connected", false);
  const row = await deps.social.forTenant(post.tenantSlug);
  if (!row || socialStatusOf(row) !== "connected") throw new ChannelError(row && socialStatusOf(row) === "reconnect_needed" ? "reconnect_needed" : "not_connected", false);
  const sealed = await deps.social.pageTokenCiphertext(row.id);
  if (!sealed) throw new ChannelError("not_connected", false);
  const pageToken = openPageToken(sealed, deps.key);
  try {
    if (mode === "find") {
      if (post.channel === "facebook") return await deps.meta.findPagePost({ pageToken, pageId: row.pageId, message: post.text, since: post.sendStartedAt ?? new Date(0) });
      if (!row.igAccountId) throw new ChannelError("not_connected", false);
      return await deps.meta.findInstagramPost({ pageToken, igAccountId: row.igAccountId, caption: post.text, since: post.sendStartedAt ?? new Date(0) });
    }
    if (post.channel === "facebook") {
      return await deps.meta.publishPagePost({ pageToken, pageId: row.pageId, message: post.text, ...(post.linkUrl ? { link: post.linkUrl } : {}), ...(photoUrl ? { photoUrl } : {}) });
    }
    if (!row.igAccountId) throw new ChannelError("not_connected", false);
    if (!photoUrl) throw new ChannelError("checks", false);
    return await deps.meta.publishInstagramPhoto({ pageToken, igAccountId: row.igAccountId, caption: post.text, photoUrl });
  } catch (error) {
    if (isMetaError(error) && error.kind === "unauthorized") await deps.social.markReconnectNeeded(row.id, (deps.now ?? (() => new Date()))(), "token_invalid");
    throw error;
  }
}

async function runOne(job: ClaimedSocialPostJob, deps: PublisherDeps & { posts: SocialPostsStore; gbp: GbpStore }, now: Date): Promise<"published" | "retrying" | "failed" | "skipped"> {
  const post = await deps.posts.get(job.tenantSlug, job.postId);
  // Edited, skipped, already posted, or not due yet: the job has nothing to do.
  if (!post || !postDue(post, now)) {
    await deps.posts.finishJob(job.id, { status: "done" });
    return "skipped";
  }
  // An auto approval stands only while the switch that made it is still the business's setting (M2 on PR #189).
  // First, the mode read with the claim, under the claim's lock: an early, cheap refusal. The mode is checked
  // again right before the send (ADR-0062 N2, compliance ruling on PR #217), because a batch runs for minutes.
  if (post.approvalKind === "auto") {
    const mode = job.postingMode;
    if (mode.mode !== "auto" || mode.changeId !== post.approvedBy) {
      await deps.posts.save(unapproved(post, now));
      await deps.posts.finishJob(job.id, { status: "done" });
      return "skipped";
    }
  }
  // The posts grant must be on the current wording version (compliance N1 on PR #189): after a
  // wording bump, a grant on older words posts nothing, owner-approved or auto.
  if (!(await postsConsentLive(post.tenantSlug, deps))) {
    await deps.posts.save({ ...post, status: "failed", failure: "no_consent", failedAt: now, updatedAt: now });
    await deps.posts.finishJob(job.id, { status: "failed", error: "no_consent" });
    return "failed";
  }
  const record = await deps.record(post.tenantSlug);
  let claimed: SocialPost;
  try {
    claimed = claimPost(post, { facts: record?.facts ?? null, ...(record?.packId ? { packId: record.packId } : {}), now });
  } catch (error) {
    if (!(error instanceof PostStateError)) throw error;
    await deps.posts.save({ ...post, status: "failed", failure: "checks", failedAt: now, updatedAt: now });
    await deps.posts.finishJob(job.id, { status: "failed", error: "checks" });
    return "failed";
  }
  // Idempotency (Product's review on PR #189): one key per post, channel and
  // approved text. An earlier attempt on this key that started a send whose
  // answer never came back may have posted, so the channel is asked first.
  const key = publishKeyOf(claimed);
  const lookFirst = sendMayHaveGone(post);
  claimed = { ...claimed, publishKey: key, sendStartedAt: lookFirst ? claimed.sendStartedAt : now };
  await deps.posts.save(claimed);
  const origin = await deps.origin(post.tenantSlug);
  const consent = consentStoreOf(deps.gbp, () => now);
  let grantId = "";
  let sent: MetaPublished | null = null;
  try {
    const published = await withConsent(
      consent,
      { tenantId: post.tenantSlug, class: "posts", action: `social.${post.channel}.post`, target: post.id, payload: (out: MetaPublished) => ({ channel: post.channel, source: post.source, externalId: out.id }) },
      async (grant) => {
        grantId = grant.id;
        if (lookFirst) {
          const found = await postToChannel(claimed, grantId, deps, origin, "find");
          if (found === "unsupported") throw new ChannelError("uncertain", false);
          if (found) return (sent = found);
          // Not there: this attempt sends, stamped as its own start.
          claimed = { ...claimed, sendStartedAt: now };
          await deps.posts.save(claimed);
        }
        // N2: the mode again, read fresh after the post is saved as publishing. A switch the claim did not see
        // stops the send here; one that commits after this read finds the post publishing, a send in flight.
        if (claimed.approvalKind === "auto") {
          const mode = await deps.posts.postingMode(claimed.tenantSlug);
          if (mode.mode !== "auto" || mode.changeId !== claimed.approvedBy) throw new ModeSwitchedError();
        }
        return postToChannel(claimed, grantId, deps, origin).then((out) => (sent = out));
      },
    );
    const actionLogId = consent.lastId();
    if (!actionLogId) throw new ConsentRecordError(post.tenantSlug, "posts", `social.${post.channel}.post`, grantId);
    await deps.posts.save(markPostPublished(claimed, { externalId: published.id, externalUrl: published.url, actionLogId }, now));
    await deps.posts.finishJob(job.id, { status: "done" });
    return "published";
  } catch (error) {
    if (error instanceof ModeSwitchedError) {
      // Nothing was sent and no action_log row was written: back to the owner as a draft, with the send
      // stamp and key cleared so a later approval of the same text is not treated as a send that may have gone.
      await deps.posts.save(unapproved({ ...claimed, sendStartedAt: null, publishKey: null }, now));
      await deps.posts.finishJob(job.id, { status: "done" });
      return "skipped";
    }
    if (error instanceof ConsentRecordError) {
      // The post is live: keep its id and link so the operator can find it and write the missing row (F4 on PR #189).
      const live = sent as MetaPublished | null;
      await deps.posts.save({ ...markPostFailed(claimed, "unrecorded", now, null), externalId: live?.id ?? null, externalUrl: live?.url ?? null });
      await deps.posts.finishJob(job.id, { status: "dead", error: "unrecorded" });
      (deps.alert ?? ((l) => console.error(JSON.stringify(l))))({ event: "social.post.unrecorded", tenantSlug: post.tenantSlug, postId: post.id, channel: post.channel, grantId });
      return "failed";
    }
    const failure = channelErrorOf(error);
    // A throttle is an answer: the channel took nothing, so the retry may send without asking first.
    if (failure.failure === "rate_limited") claimed = { ...claimed, sendStartedAt: null };
    if (failure.retryable && job.attempts < job.maxAttempts) {
      const at = new Date(now.getTime() + retryDelayMs(job.attempts));
      await deps.posts.save(markPostFailed(claimed, failure.failure, now, at));
      await deps.posts.retryJob(job.id, at, failure.failure);
      return "retrying";
    }
    await deps.posts.save(markPostFailed(claimed, failure.failure, now, null));
    await deps.posts.finishJob(job.id, { status: failure.retryable ? "dead" : "failed", error: failure.failure });
    return "failed";
  }
}

/**
 * Posts left in `publishing` by a run that died mid-send (Product's review
 * on PR #189). The send may or may not have gone out, so each goes back to
 * approved with a retry due now; the retry asks the channel first
 * (`sendMayHaveGone`) and never posts twice. One out of tries, or on Google,
 * which cannot be asked, fails as `uncertain`, with no retry button.
 */
export async function recoverStuckPosts(posts: SocialPostsStore, now: Date, alert: (line: Record<string, string>) => void): Promise<number> {
  let n = 0;
  for (const post of await posts.stuckPublishing(new Date(now.getTime() - STUCK_AFTER_MS))) {
    const job = (await posts.jobs(post.tenantSlug)).find((j) => j.postId === post.id);
    const triesLeft = job !== undefined && job.attempts < job.maxAttempts;
    if (triesLeft && post.channel !== "google") {
      await posts.save(markPostFailed(post, "unavailable", now, now));
      await posts.retryJob(job.id, now, "stuck");
    } else {
      await posts.save(markPostFailed(post, "uncertain", now, null));
      if (job) await posts.finishJob(job.id, { status: "dead", error: "uncertain" });
      alert({ event: "social.post.uncertain", tenantSlug: post.tenantSlug, postId: post.id, channel: post.channel });
    }
    n += 1;
  }
  return n;
}

export async function runSocialPublishing(deps: PublisherDeps): Promise<PublishRunOutcome> {
  if (!(deps.enabled ?? socialPostingLive())) return { status: "disabled" };
  if (!deps.posts || !deps.gbp) return { status: "not_configured" };
  const now = (deps.now ?? (() => new Date()))();
  const counts = { published: 0, retrying: 0, failed: 0, skipped: 0 };
  const ready = { ...deps, posts: deps.posts, gbp: deps.gbp };
  await recoverStuckPosts(deps.posts, now, deps.alert ?? ((l) => console.error(JSON.stringify(l))));
  for (const job of await deps.posts.claimDue(now, deps.batch ?? 25)) {
    try {
      counts[await runOne(job, ready, now)] += 1;
    } catch {
      // A store error leaves the job for its lease to lapse; the run goes on.
      counts.failed += 1;
    }
  }
  return { status: "ran", ...counts };
}
