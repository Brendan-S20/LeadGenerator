import { createHash, randomUUID } from "node:crypto";
import type { GbpStore } from "@/app/_lib/gbp/store";
import type { PackId } from "@/lib/industry/packs";
import type { SocialPostsStore } from "@/lib/providers/db/social-posts";
import { socialStatusOf, type SocialStore } from "@/lib/providers/db/social-connections";
import type { BusinessFacts } from "@/lib/schemas/site";
import { draftText, type DraftSubject } from "@/lib/social/draft-text";
import { SOCIAL_CHANNELS, type PostViolation, type SocialChannel } from "@/lib/social/post-rules";
import {
  approvePost,
  autoApprovePost,
  editPost,
  newDraft,
  PostStateError,
  retryPost,
  skipPost,
  violationsOf,
  type PostSource,
  type SocialPost,
} from "@/lib/social/post-state";
import type { PostingMode, PostingModeChange, PostingModeState } from "@/lib/social/posting-mode";
import { POSTS_CONSENT_EVIDENCE, POSTS_CONSENT_STATUS } from "./post-copy";
import { socialPostNoticeReady } from "@/app/_lib/owner-notices/gate";
import { gbpOn, socialOn } from "@/app/_lib/test-site/switch";

/**
 * Issue #180: social drafts, the owner's composer actions, and each
 * business's posting mode. Every entry point refuses while
 * SOCIAL_POSTING_LIVE is off, before any read, except turning posting off
 * and switching back to approve-first: a business taking permission back
 * never waits on a flag (the INV-5 rule).
 *
 * The tenant is always the caller's (the signed-in session's slug); a post id
 * from a form is looked up under that tenant only.
 *
 * What triggers a draft: a new blog post, a new service, a new product, a
 * new or changed offer. Each makes one draft per connected channel. With
 * auto-post on, a draft that passes every check is approved by the setting
 * and queued; one that fails waits for the owner. Nothing is posted here:
 * the publishing job (`./publisher.ts`) posts.
 */

export interface PostDeps {
  readonly posts: SocialPostsStore | null;
  readonly social: SocialStore | null;
  /** The Business Profile store: the live location for Google, and the `posts` consent grant (consent_grants, 0001). */
  readonly gbp: GbpStore | null;
  /** True once GBP_ENABLED is on. Google drafts are made only then. */
  readonly googleEnabled: boolean;
  readonly enabled?: boolean;
  /** Whether the publishing job can post to Meta. Unset in the app: `META_POSTING_WIRED`. */
  readonly metaWired?: boolean;
  /** Tests only. Whether a post's owner notice can be sent. Falls back to `socialPostNoticeReady`. */
  readonly postNoticeReady?: (tenantSlug: string) => Promise<boolean>;
  readonly now?: () => Date;
  /** The confirmed record and pack, for the content checks. Null when the tenant has none. */
  record(slug: string): Promise<{ facts: BusinessFacts; packId?: PackId } | null>;
  /** The site's canonical https origin, or null before it has one. */
  origin(slug: string): Promise<string | null>;
  /** True when the photo is the tenant's own approved upload under a live grant (ADR-0019). */
  photoUsable(slug: string, mediaId: string): Promise<boolean>;
  /** Tests only: record a grant while the consent wording is still a draft (the GBP precedent, `recordInviteSent`). */
  readonly allowDraftCopy?: boolean;
}

const nowOf = (deps: PostDeps) => (deps.now ?? (() => new Date()))();
const live = (deps: PostDeps, slug: string) => deps.enabled ?? socialOn(slug);

/** The publishing job posts to Google only (#676). Turn on when it can post to Facebook and Instagram. */
export const META_POSTING_WIRED = false;

/** False for a Facebook or Instagram post while nothing could send it: it is not approved or queued. */
const canQueue = (channel: SocialChannel, deps: PostDeps) => channel === "google" || (deps.metaWired ?? META_POSTING_WIRED);

/** The channels a draft is made for: Facebook and Instagram from the connected Page, Google from a live location. */
export async function connectedChannels(slug: string, deps: PostDeps): Promise<SocialChannel[]> {
  const out: SocialChannel[] = [];
  if ((deps.googleEnabled || gbpOn(slug)) && deps.gbp && (await deps.gbp.connections(slug)).some((c) => !c.revokedAt)) out.push("google");
  const row = deps.social ? await deps.social.forTenant(slug) : null;
  if (row && socialStatusOf(row) === "connected") {
    out.push("facebook");
    if (row.igAccountId) out.push("instagram");
  }
  return SOCIAL_CHANNELS.filter((c) => out.includes(c));
}

/** A live `posts` grant on the current wording version. A grant on older words authorizes nothing (INV-14). */
export async function postsConsentLive(slug: string, deps: Pick<PostDeps, "gbp">): Promise<boolean> {
  if (!deps.gbp) return false;
  const grant = await deps.gbp.activeGrant(slug, "posts");
  return grant !== null && grant.evidence === POSTS_CONSENT_EVIDENCE;
}

// --------------------------------------------------------------- drafting

export interface DraftRequest {
  readonly subject: DraftSubject;
  readonly sourceId: string;
  /** The path on the site the post links to, such as /blog/spring-checklist. */
  readonly path: string;
  readonly photoMediaId: string | null;
}

export type DraftOutcome = { readonly kind: "disabled" | "unavailable" | "no_channels" } | { readonly kind: "drafted"; readonly created: number; readonly autoApproved: number };

/** The version of a source: a changed offer makes new drafts, an unchanged one does not. */
export function sourceVersionOf(subject: DraftSubject): string {
  if (subject.source !== "promo") return "1";
  return createHash("sha256").update(JSON.stringify([subject.offerText, subject.terms, subject.endsOn]), "utf8").digest("hex").slice(0, 16);
}

export async function createDrafts(slug: string, request: DraftRequest, deps: PostDeps): Promise<DraftOutcome> {
  if (!live(deps, slug)) return { kind: "disabled" };
  if (!deps.posts) return { kind: "unavailable" };
  const channels = await connectedChannels(slug, deps);
  if (channels.length === 0) return { kind: "no_channels" };
  const now = nowOf(deps);
  const origin = await deps.origin(slug);
  const link = origin ? `${origin.replace(/\/+$/, "")}${request.path}` : null;
  const photo = request.photoMediaId && (await deps.photoUsable(slug, request.photoMediaId)) ? request.photoMediaId : null;
  const mode = await deps.posts.postingMode(slug);
  const record = mode.mode === "auto" ? await deps.record(slug) : null;
  let created = 0;
  let autoApproved = 0;
  for (const channel of channels) {
    const draft = newDraft(
      {
        id: randomUUID(),
        tenantSlug: slug,
        channel,
        source: request.subject.source,
        sourceId: request.sourceId,
        sourceVersion: sourceVersionOf(request.subject),
        text: draftText(request.subject, channel, link),
        photoMediaId: photo,
        linkUrl: link,
      },
      now,
    );
    const { post, inserted } = await deps.posts.insertDraft(draft);
    if (!inserted) continue;
    created += 1;
    if (await tryAutoApprove(post, mode, record, deps, now)) autoApproved += 1;
  }
  return { kind: "drafted", created, autoApproved };
}

/** INV-2: the publisher holds every post while this is false, so no approval is offered or taken. */
const noticeReady = (slug: string, deps: PostDeps) => (deps.postNoticeReady ?? socialPostNoticeReady)(slug);

/** With auto-post on and posting allowed, approves and queues a draft that passes every check. */
async function tryAutoApprove(post: SocialPost, mode: PostingModeState, record: Awaited<ReturnType<PostDeps["record"]>>, deps: PostDeps, now: Date): Promise<boolean> {
  // No confirmed record means the INV-9 check cannot run, so the post waits for the owner (F5 on PR #189).
  if (mode.mode !== "auto" || !canQueue(post.channel, deps) || !deps.posts || !record || !(await noticeReady(post.tenantSlug, deps)) || !(await postsConsentLive(post.tenantSlug, deps))) return false;
  try {
    const approved = autoApprovePost(post, mode, { facts: record.facts, ...(record.packId ? { packId: record.packId } : {}), now });
    await deps.posts.save(approved);
    await deps.posts.enqueue(post.tenantSlug, post.id, now);
    return true;
  } catch (error) {
    if (error instanceof PostStateError) return false;
    throw error;
  }
}

// ------------------------------------------------------------- the owner

export type OwnerPostResult = { readonly ok: true; readonly code: string } | { readonly ok: false; readonly code: string; readonly violations?: readonly PostViolation[] };

const refusal = (code: string, violations?: readonly PostViolation[]): OwnerPostResult => ({ ok: false, code, ...(violations ? { violations } : {}) });

async function ownerPost(slug: string, postId: string, deps: PostDeps): Promise<SocialPost | OwnerPostResult> {
  if (!live(deps, slug)) return refusal("unavailable");
  if (!deps.posts) return refusal("unavailable");
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return refusal("not_found");
  return (await deps.posts.get(slug, postId)) ?? refusal("not_found");
}

const isPost = (v: SocialPost | OwnerPostResult): v is SocialPost => "channel" in v;

function stateRefusal(error: unknown): OwnerPostResult {
  if (!(error instanceof PostStateError)) throw error;
  if (error.code === "checks") return refusal("checks", error.violations);
  if (error.code === "schedule") return refusal("schedule");
  if (error.code === "approval_stale") return refusal("stale");
  return refusal("invalid");
}

export async function ownerEditPost(slug: string, args: { postId: string; userId: string; text: string; photoMediaId: string | null }, deps: PostDeps): Promise<OwnerPostResult> {
  const post = await ownerPost(slug, args.postId, deps);
  if (!isPost(post)) return post;
  if (args.text.length > 10_000) return refusal("checks", ["too_long"]);
  if (args.photoMediaId && !(await deps.photoUsable(slug, args.photoMediaId))) return refusal("photo");
  try {
    await deps.posts!.save(editPost(post, { text: args.text, photoMediaId: args.photoMediaId }, { kind: "owner", userId: args.userId }, nowOf(deps)));
    return { ok: true, code: "saved" };
  } catch (error) {
    return stateRefusal(error);
  }
}

export async function ownerApprovePost(slug: string, args: { postId: string; userId: string; scheduledFor: Date | null }, deps: PostDeps): Promise<OwnerPostResult> {
  const post = await ownerPost(slug, args.postId, deps);
  if (!isPost(post)) return post;
  if (!canQueue(post.channel, deps)) return refusal("unavailable");
  if (!(await noticeReady(slug, deps))) return refusal("invalid");
  if (post.photoMediaId && !(await deps.photoUsable(slug, post.photoMediaId))) return refusal("photo");
  const now = nowOf(deps);
  const record = await deps.record(slug);
  try {
    const approved = approvePost(post, { kind: "owner", userId: args.userId }, { facts: record?.facts ?? null, ...(record?.packId ? { packId: record.packId } : {}), now, scheduledFor: args.scheduledFor });
    await deps.posts!.save(approved);
    await deps.posts!.enqueue(slug, post.id, approved.scheduledFor ?? now);
    return { ok: true, code: approved.scheduledFor ? "scheduled" : "approved" };
  } catch (error) {
    return stateRefusal(error);
  }
}

export async function ownerSkipPost(slug: string, args: { postId: string; userId: string }, deps: PostDeps): Promise<OwnerPostResult> {
  const post = await ownerPost(slug, args.postId, deps);
  if (!isPost(post)) return post;
  try {
    await deps.posts!.save(skipPost(post, { kind: "owner", userId: args.userId }, nowOf(deps)));
    return { ok: true, code: "skipped" };
  } catch (error) {
    return stateRefusal(error);
  }
}

export async function ownerRetryPost(slug: string, args: { postId: string; userId: string }, deps: PostDeps, retryable: readonly string[]): Promise<OwnerPostResult> {
  const post = await ownerPost(slug, args.postId, deps);
  if (!isPost(post)) return post;
  if (!canQueue(post.channel, deps)) return refusal("unavailable");
  if (post.status !== "failed" || !post.failure || !retryable.includes(post.failure) || !(await noticeReady(slug, deps))) return refusal("invalid");
  const now = nowOf(deps);
  try {
    await deps.posts!.save(retryPost(post, { kind: "owner", userId: args.userId }, now));
    await deps.posts!.enqueue(slug, post.id, now);
    return { ok: true, code: "retrying" };
  } catch (error) {
    return stateRefusal(error);
  }
}

// ------------------------------------------------------ consent and mode

/**
 * INV-1: the owner turns posting on. One unticked box; the stored evidence is
 * always `POSTS_CONSENT_WORDING`. However the earlier grant went (a Google
 * disconnect, a wording change), posting starts again on approve-first (#673).
 */
export async function ownerAllowPosting(slug: string, args: { userId: string; agreed: boolean }, deps: PostDeps): Promise<OwnerPostResult> {
  if (!live(deps, slug) || !deps.gbp || !deps.posts) return refusal("unavailable");
  // A grant's evidence must be words the compliance officer approved (M3 on PR #189).
  if (POSTS_CONSENT_STATUS !== ("approved" as string) && !deps.allowDraftCopy) return refusal("copy_not_approved");
  if (!args.agreed) return refusal("consent_box");
  if (!(await postsConsentLive(slug, deps))) {
    // A grant on older words is revoked first, so only the current version stands.
    await deps.gbp.revokeGrants(slug, ["posts"], nowOf(deps));
    // Before the grant, so auto-post is never live on it, even if this write fails.
    await backToApproveFirst(slug, args.userId, deps.posts, nowOf(deps));
    await deps.gbp.grant({ tenantSlug: slug, class: "posts", grantedBy: args.userId, grantedAt: nowOf(deps), method: "portal_toggle", evidence: POSTS_CONSENT_EVIDENCE });
  }
  return { ok: true, code: "consent_on" };
}

/**
 * The owner turns posting off. Not behind the flag. Revokes the grant, and a
 * business on auto-post goes back to approve-first, with its audit row, so
 * turning posting on again never quietly resumes auto-posting.
 *
 * Once the grant is revoked posting is off, and the answer says so even when
 * the switch back to approve-first then fails: nothing posts without a grant,
 * and `ownerAllowPosting` switches back before it grants again.
 */
export async function ownerStopPosting(slug: string, args: { userId: string }, deps: PostDeps): Promise<OwnerPostResult> {
  if (!deps.gbp) return refusal("unavailable");
  const now = nowOf(deps);
  await deps.gbp.revokeGrants(slug, ["posts"], now);
  if (deps.posts) {
    try {
      await backToApproveFirst(slug, args.userId, deps.posts, now);
    } catch {
      console.error(JSON.stringify({ event: "social.posts.approve_first_failed", tenant: slug }));
    }
  }
  return { ok: true, code: "consent_off" };
}

/** A business on auto-post goes back to approve-first, with its audit row and its unsent auto approvals returned. */
async function backToApproveFirst(slug: string, userId: string, posts: SocialPostsStore, now: Date): Promise<void> {
  if ((await posts.postingMode(slug)).mode !== "auto") return;
  await posts.setPostingMode(slug, "approve", { id: userId, kind: "owner" }, now);
  await returnAutoApprovals(slug, posts, now);
}

export type ModeResult = { readonly ok: true; readonly change: PostingModeChange | null } | { readonly ok: false; readonly code: "unavailable" | "consent_needed" | "owner_only" };

/**
 * Switches the business between approve-first and auto-post, writing the
 * audit row (who, when, from, to). Choosing approve-first is never behind the
 * flag or the grant. Choosing auto needs posting allowed.
 */
export async function setPostingMode(slug: string, args: { mode: PostingMode; by: { id: string; kind: "owner" | "operator" } }, deps: PostDeps): Promise<ModeResult> {
  if (!deps.posts) return { ok: false, code: "unavailable" };
  if (args.mode === "auto") {
    // Only the business's own owner may turn auto-post on; an operator may only turn it off (M1 on PR #189).
    if (args.by.kind !== "owner") return { ok: false, code: "owner_only" };
    if (!live(deps, slug)) return { ok: false, code: "unavailable" };
    if (!(await postsConsentLive(slug, deps))) return { ok: false, code: "consent_needed" };
  }
  const now = nowOf(deps);
  const change = await deps.posts.setPostingMode(slug, args.mode, args.by, now);
  if (change && args.mode === "approve") await returnAutoApprovals(slug, deps.posts, now);
  return { ok: true, change };
}

/**
 * Back on approve-first, every post the auto-post setting approved and that
 * has not gone out goes back to the owner as a draft (M2 on PR #189). The
 * publishing job checks the same thing again before it posts.
 */
export async function returnAutoApprovals(slug: string, posts: SocialPostsStore, now: Date): Promise<number> {
  let n = 0;
  for (const p of await posts.list(slug)) {
    if (p.status !== "approved" || p.approvalKind !== "auto") continue;
    await posts.save(unapproved(p, now));
    n += 1;
  }
  return n;
}

/** An approved post back to a draft, its approval cleared. */
export function unapproved(p: SocialPost, now: Date): SocialPost {
  return { ...p, status: "drafted", approvalKind: null, approvedBy: null, approvedAt: null, approvedHash: null, scheduledFor: null, updatedAt: now };
}

/**
 * A live `posts` grant on any wording: the owner may always turn it off, switch
 * or no switch (INV-5). A read that fails throws: it is not "no permission".
 */
export async function holdsPostsGrant(slug: string, deps: PostDeps): Promise<boolean> {
  return Boolean(await deps.gbp?.activeGrant(slug, "posts"));
}

// ------------------------------------------------------------- the view

export interface ComposerPostView {
  readonly id: string;
  readonly channel: SocialChannel;
  readonly source: PostSource;
  readonly status: SocialPost["status"];
  readonly text: string;
  readonly photoMediaId: string | null;
  readonly linkUrl: string | null;
  readonly scheduledFor: Date | null;
  readonly approvalKind: SocialPost["approvalKind"];
  readonly failure: SocialPost["failure"];
  readonly externalUrl: string | null;
  readonly publishedAt: Date | null;
  readonly createdAt: Date;
  /** What blocks an approval now, for a draft. */
  readonly violations: readonly PostViolation[];
}

export type ComposerView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly channels: readonly SocialChannel[];
      readonly consent: boolean;
      /** False while no post can go out (INV-2): approve, schedule and retry are not offered. */
      readonly approvable: boolean;
      readonly mode: PostingModeState;
      readonly drafts: readonly ComposerPostView[];
      readonly queued: readonly ComposerPostView[];
      readonly history: readonly ComposerPostView[];
    };

export async function composerView(slug: string, deps: PostDeps): Promise<ComposerView> {
  if (!live(deps, slug)) return { kind: "hidden" };
  if (!deps.posts) return { kind: "unavailable" };
  const [channels, consent, mode, rows, record, approvable] = await Promise.all([connectedChannels(slug, deps), postsConsentLive(slug, deps), deps.posts.postingMode(slug), deps.posts.list(slug), deps.record(slug), noticeReady(slug, deps)]);
  const ctx = { facts: record?.facts ?? null, ...(record?.packId ? { packId: record.packId } : {}), now: nowOf(deps) };
  const view = (p: SocialPost): ComposerPostView => ({
    id: p.id,
    channel: p.channel,
    source: p.source,
    status: p.status,
    text: p.text,
    photoMediaId: p.photoMediaId,
    linkUrl: p.linkUrl,
    scheduledFor: p.scheduledFor,
    approvalKind: p.approvalKind,
    failure: p.failure,
    externalUrl: p.externalUrl,
    publishedAt: p.publishedAt,
    createdAt: p.createdAt,
    violations: p.status === "drafted" ? violationsOf(p, ctx) : [],
  });
  return {
    kind: "ready",
    channels,
    consent,
    approvable,
    mode,
    drafts: rows.filter((p) => p.status === "drafted").map(view),
    queued: rows.filter((p) => p.status === "approved" || p.status === "publishing").map(view),
    history: rows.filter((p) => p.status === "published" || p.status === "failed" || p.status === "skipped").map(view),
  };
}
