import { describe, expect, it, vi } from "vitest";
import { composerView, createDrafts, ownerAllowPosting, ownerApprovePost, ownerEditPost, ownerRetryPost, ownerSkipPost, ownerStopPosting, setPostingMode } from "./posts";
import { RETRYABLE_FAILURES, POSTS_CONSENT_EVIDENCE, POSTS_CONSENT_WORDING } from "./post-copy";
import { recoverStuckPosts, runSocialPublishing, STUCK_AFTER_MS } from "./publisher";
import { onBlogPostCreated, onOfferSaved, onProductCreated, syncBlogDrafts, syncServiceDrafts } from "./triggers";
import { FACTS, KEY, OWNER, PHOTO, PRODUCT, SLUG, postsHarness } from "./posts-testing";
import { GbpError } from "@/lib/providers/gbp";
import { disconnectManager } from "@/app/_lib/gbp/manager";
import { managerGoogle } from "@/app/_lib/gbp/testing";
import { socialStatusOf } from "@/lib/providers/db/social-connections";
import type { ClaimedSocialPostJob, SocialPostsStore } from "@/lib/providers/db/social-posts";

/**
 * Issue #180 end to end on the fakes: the triggers, the composer's owner
 * acts, the approve or auto-post choice with its audit rows, and the
 * publishing job. Meta and Google are fakes; nothing leaves the process.
 */

describe("drafts from the four triggers", () => {
  it("adding a product makes a draft for Google, Facebook and Instagram, with the photo and a link to its page", async () => {
    const h = await postsHarness();
    const out = await onProductCreated(SLUG, PRODUCT, h.deps);
    expect(out).toEqual({ kind: "drafted", created: 3, autoApproved: 0 });
    const rows = await h.posts.list(SLUG);
    expect(rows.map((r) => r.channel).sort()).toEqual(["facebook", "google", "instagram"]);
    for (const r of rows) {
      expect(r).toMatchObject({ status: "drafted", source: "product", sourceId: PRODUCT.id, photoMediaId: PHOTO, linkUrl: `https://woodward-plumbing.customerready.app/shop/p/${PRODUCT.id}` });
    }
    expect(rows.find((r) => r.channel === "google")!.text).not.toContain("https://");
    expect(rows.find((r) => r.channel === "facebook")!.text).toContain(`/shop/p/${PRODUCT.id}`);
    expect(rows.find((r) => r.channel === "instagram")!.text).toContain("More at woodward-plumbing.customerready.app");
  });

  it("a trigger that fires twice drafts once; a changed offer drafts again, an unchanged one does not", async () => {
    const h = await postsHarness();
    await onProductCreated(SLUG, PRODUCT, h.deps);
    expect(await onProductCreated(SLUG, PRODUCT, h.deps)).toEqual({ kind: "drafted", created: 0, autoApproved: 0 });
    await onOfferSaved(SLUG, { offerText: "$50 off a drain cleaning", terms: "One per home.", endsOn: "2026-12-24" }, h.deps);
    await onOfferSaved(SLUG, { offerText: "$50 off a drain cleaning", terms: "One per home.", endsOn: "2026-12-24" }, h.deps);
    await onOfferSaved(SLUG, { offerText: "$60 off a drain cleaning", terms: "One per home.", endsOn: "2026-12-24" }, h.deps);
    const promos = (await h.posts.list(SLUG)).filter((r) => r.source === "promo");
    expect(promos).toHaveLength(6);
    expect(promos.find((r) => r.channel === "facebook" && r.text.startsWith("$60"))!.text).toContain("Ends December 24.");
  });

  it("only connected channels get a draft; nothing connected drafts nothing", async () => {
    const noIg = await postsHarness({ instagram: false, google: false });
    await onProductCreated(SLUG, PRODUCT, noIg.deps);
    expect((await noIg.posts.list(SLUG)).map((r) => r.channel)).toEqual(["facebook"]);
    const none = await postsHarness({ facebook: false, google: false });
    expect(await onProductCreated(SLUG, PRODUCT, none.deps)).toEqual({ kind: "no_channels" });
  });

  it("a hidden product drafts nothing, and with SOCIAL_POSTING_LIVE off no trigger reads anything", async () => {
    const h = await postsHarness();
    expect(await onProductCreated(SLUG, { ...PRODUCT, hidden: true }, h.deps)).toBeNull();
    const off = { ...h.deps, enabled: false, posts: null };
    expect(await createDrafts(SLUG, { subject: { source: "product", name: "x" }, sourceId: "x", path: "/", photoMediaId: null }, off)).toEqual({ kind: "disabled" });
    expect(await onProductCreated(SLUG, PRODUCT)).toEqual({ kind: "disabled" });
    expect(await h.posts.list(SLUG)).toHaveLength(0);
  });

  it("services: the first look records what exists; only a service new to the record drafts", async () => {
    const h = await postsHarness({ google: false });
    expect(await syncServiceDrafts(SLUG, FACTS, false, h.deps)).toBe(0);
    expect(await syncServiceDrafts(SLUG, FACTS, false, h.deps)).toBe(0);
    const added = { services: [...FACTS.services, { name: "Sump pump install", description: "Same week in most of Detroit" }] };
    expect(await syncServiceDrafts(SLUG, added, true, h.deps)).toBe(2);
    expect(await syncServiceDrafts(SLUG, added, true, h.deps)).toBe(0);
    const fb = (await h.posts.list(SLUG)).find((r) => r.channel === "facebook")!;
    expect(fb.text).toBe("We now offer Sump pump install. Same week in most of Detroit.\n\nDetails: https://woodward-plumbing.customerready.app/services");
  });

  it("a blog post drafts on its day, not before, with its photo and page", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    const post = { id: "9a2b3c4d-0000-4000-8000-000000000001", tenantSlug: SLUG, slug: "winter-pipes", title: "Keep pipes from freezing", body: "Open the cabinet doors under sinks on cold nights.\n\nSecond paragraph.", photoMediaId: PHOTO, publishOn: "2026-11-20", createdBy: OWNER, createdAt: h.now(), updatedAt: h.now() };
    expect(await syncBlogDrafts(SLUG, [post], "2026-11-11", h.deps)).toBe(0);
    expect(await syncBlogDrafts(SLUG, [post], "2026-11-20", h.deps)).toBe(1);
    const [fb] = await h.posts.list(SLUG);
    expect(fb).toMatchObject({ source: "blog", photoMediaId: PHOTO, linkUrl: "https://woodward-plumbing.customerready.app/blog/winter-pipes" });
    expect(fb!.text).toBe("Keep pipes from freezing\n\nOpen the cabinet doors under sinks on cold nights.\n\nRead the full post: https://woodward-plumbing.customerready.app/blog/winter-pipes");
    expect(await onBlogPostCreated(SLUG, post, h.deps)).toEqual({ kind: "drafted", created: 0, autoApproved: 0 });
  });
});

describe("approve or auto-post, per business", () => {
  it("a new business starts on approve-first, with no audit row", async () => {
    const h = await postsHarness();
    expect(await h.posts.postingMode(SLUG)).toEqual({ mode: "approve", changeId: null, changedAt: null });
    expect(await h.posts.modeChanges(SLUG)).toEqual([]);
  });

  it("each switch writes an audit row with who made it and when; saving the same choice writes none", async () => {
    const h = await postsHarness();
    const first = await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    expect(first.ok && first.change).toMatchObject({ tenantSlug: SLUG, fromMode: "approve", toMode: "auto", changedBy: OWNER, changedByKind: "owner", changedAt: h.now() });
    h.advance(60_000);
    expect(await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps)).toEqual({ ok: true, change: null });
    h.advance(60_000);
    await setPostingMode(SLUG, { mode: "approve", by: { id: "op_7", kind: "operator" } }, h.deps);
    const changes = await h.posts.modeChanges(SLUG);
    expect(changes.map((c) => [c.fromMode, c.toMode, c.changedBy, c.changedByKind, c.changedAt.toISOString()])).toEqual([
      ["auto", "approve", "op_7", "operator", "2026-11-11T15:02:00.000Z"],
      ["approve", "auto", OWNER, "owner", "2026-11-11T15:00:00.000Z"],
    ]);
    const state = await h.posts.postingMode(SLUG);
    expect(state).toMatchObject({ mode: "approve", changeId: changes[0]!.id });
  });

  it("auto-post needs posting allowed; approve-first never does, and works with the flag off", async () => {
    const h = await postsHarness({ consent: false });
    expect(await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps)).toEqual({ ok: false, code: "consent_needed" });
    expect(await h.posts.modeChanges(SLUG)).toEqual([]);
    expect(await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, { ...h.deps, enabled: false })).toEqual({ ok: false, code: "unavailable" });
    expect((await setPostingMode(SLUG, { mode: "approve", by: { id: OWNER, kind: "owner" } }, { ...h.deps, enabled: false })).ok).toBe(true);
  });

  it("with auto-post on, a draft that passes every check is approved by the setting and queued; one that fails waits for the owner", async () => {
    const h = await postsHarness();
    const set = await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    const changeId = set.ok ? set.change!.id : "";
    // Instagram's draft has the photo; the product name keeps every check clean.
    expect(await onProductCreated(SLUG, PRODUCT, h.deps)).toEqual({ kind: "drafted", created: 3, autoApproved: 3 });
    for (const r of await h.posts.list(SLUG)) expect(r).toMatchObject({ status: "approved", approvalKind: "auto", approvedBy: changeId });
    expect(await h.posts.jobs(SLUG)).toHaveLength(3);
    // A product with no photo: Instagram's draft fails its check and waits; the other two go.
    const out = await onProductCreated(SLUG, { id: "7d1e2c55-1111-4a2b-9c3d-000000000002", name: "Pipe wrap", photos: [], hidden: false }, h.deps);
    expect(out).toEqual({ kind: "drafted", created: 3, autoApproved: 2 });
    const ig = (await h.posts.list(SLUG)).find((r) => r.sourceId.endsWith("02") && r.channel === "instagram")!;
    expect(ig.status).toBe("drafted");
    const view = await composerView(SLUG, h.deps);
    expect(view.kind === "ready" && view.drafts[0]!.violations).toEqual(["photo_required"]);
  });

  it("says posting is off when the grant is revoked but the switch back to approve-first fails, and auto-post does not resume", async () => {
    const h = await postsHarness();
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    const posts = { ...h.posts, setPostingMode: async () => Promise.reject(new Error("db away")) };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ownerStopPosting(SLUG, { userId: OWNER }, { ...h.deps, posts })).toEqual({ ok: true, code: "consent_off" });
    expect(log.mock.calls.join()).toContain("social.posts.approve_first_failed");
    log.mockRestore();
    expect(await h.gbp.activeGrant(SLUG, "posts")).toBeNull();
    // Turning posting on again cannot grant until the switch back lands.
    await expect(ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, { ...h.deps, posts })).rejects.toThrow("db away");
    expect(await h.gbp.activeGrant(SLUG, "posts")).toBeNull();
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, h.deps)).toEqual({ ok: true, code: "consent_on" });
    expect((await h.posts.postingMode(SLUG)).mode).toBe("approve");
  });

  it("turning posting off revokes the grant and puts an auto-post business back on approve-first, with its audit row", async () => {
    const h = await postsHarness();
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    h.advance(1000);
    expect(await ownerStopPosting(SLUG, { userId: OWNER }, { ...h.deps, enabled: false })).toEqual({ ok: true, code: "consent_off" });
    expect(await h.gbp.activeGrant(SLUG, "posts")).toBeNull();
    expect((await h.posts.postingMode(SLUG)).mode).toBe("approve");
    expect((await h.posts.modeChanges(SLUG))[0]).toMatchObject({ fromMode: "auto", toMode: "approve", changedBy: OWNER });
    // Turning posting on again needs the box ticked, and stores the exact wording.
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: false }, h.deps)).toEqual({ ok: false, code: "consent_box" });
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, h.deps)).toEqual({ ok: true, code: "consent_on" });
    expect((await h.gbp.activeGrant(SLUG, "posts"))?.evidence).toBe(POSTS_CONSENT_EVIDENCE);
    expect(POSTS_CONSENT_EVIDENCE.endsWith(POSTS_CONSENT_WORDING)).toBe(true);
    expect((await h.posts.postingMode(SLUG)).mode).toBe("approve");
  });

  it("M1: only the owner turns auto-post on; an operator may only turn it off", async () => {
    const h = await postsHarness();
    expect(await setPostingMode(SLUG, { mode: "auto", by: { id: "op_7", kind: "operator" } }, h.deps)).toEqual({ ok: false, code: "owner_only" });
    expect(await h.posts.modeChanges(SLUG)).toEqual([]);
    await expect(h.posts.setPostingMode(SLUG, "auto", { id: "op_7", kind: "operator" }, h.now())).rejects.toThrow(/only the owner/);
  });

  it("M2: back on approve-first, auto-approved posts not yet out return to the owner, and the job never posts one", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    expect(fb!.status).toBe("approved");
    await setPostingMode(SLUG, { mode: "approve", by: { id: OWNER, kind: "owner" } }, h.deps);
    expect((await h.posts.get(SLUG, fb!.id))!).toMatchObject({ status: "drafted", approvalKind: null, approvedHash: null });
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 0 });
    expect(h.meta.posts).toEqual([]);
  });

  it("M2: the job itself refuses an auto approval whose switch is no longer the setting", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    // The mode moves under the post without the sweep, as a direct store write could.
    await h.posts.setPostingMode(SLUG, "approve", { id: "op_7", kind: "operator" }, h.now());
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 0, skipped: 1 });
    expect((await h.posts.get(SLUG, fb!.id))!.status).toBe("drafted");
    expect(h.meta.posts).toEqual([]);
  });

  it("M3: no grant is recorded while the consent wording is a draft; a grant on older words authorizes nothing", async () => {
    const h = await postsHarness({ consent: false });
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, { ...h.deps, allowDraftCopy: undefined })).toEqual({ ok: false, code: "copy_not_approved" });
    expect(await h.gbp.activeGrant(SLUG, "posts")).toBeNull();
    await h.gbp.grant({ tenantSlug: SLUG, class: "posts", grantedBy: OWNER, grantedAt: h.now(), method: "portal_toggle", evidence: "posts v0: older words" });
    expect(await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps)).toEqual({ ok: false, code: "consent_needed" });
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, h.deps)).toEqual({ ok: true, code: "consent_on" });
    expect((await h.gbp.activeGrant(SLUG, "posts"))?.evidence).toBe(POSTS_CONSENT_EVIDENCE);
  });

  it("F5: with no confirmed record, auto-post waits for the owner", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    expect(await onProductCreated(SLUG, PRODUCT, { ...h.deps, record: async () => null })).toEqual({ kind: "drafted", created: 1, autoApproved: 0 });
  });

  it("F3: an offer tied to a review never auto-posts", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onOfferSaved(SLUG, { offerText: "10% off when you leave us a Google review", terms: "", endsOn: "2026-12-24" }, h.deps);
    const [fb] = await h.posts.list(SLUG);
    expect(fb!.status).toBe("drafted");
    const view = await composerView(SLUG, h.deps);
    expect(view.kind === "ready" && view.drafts[0]!.violations).toContain("incentive");
  });
});

describe("the publishing job", () => {
  it("approving the product's three drafts posts all three, each with an action_log row, a link and the photo", async () => {
    const h = await postsHarness();
    await onProductCreated(SLUG, PRODUCT, h.deps);
    for (const r of await h.posts.list(SLUG)) expect(await ownerApprovePost(SLUG, { postId: r.id, userId: OWNER, scheduledFor: null }, h.deps)).toEqual({ ok: true, code: "approved" });
    expect(await runSocialPublishing(h.publisher)).toEqual({ status: "ran", published: 3, retrying: 0, failed: 0, skipped: 0 });
    const rows = await h.posts.list(SLUG);
    expect(rows.every((r) => r.status === "published" && r.actionLogId && r.externalId)).toBe(true);
    expect(h.meta.posts.map((p) => p.kind).sort()).toEqual(["instagram", "page"]);
    expect(h.meta.posts.every((p) => p.photoUrl === `https://woodward-plumbing.customerready.app/_media/${PHOTO}/1280.webp`)).toBe(true);
    const google = h.google.writes.filter((w) => w.kind === "createPost");
    expect(google).toHaveLength(1);
    expect(google[0]!.post).toMatchObject({ callToAction: { actionType: "SHOP" } });
    const log = await h.gbp.actions(SLUG);
    expect(log.filter((a) => a.class === "posts").map((a) => a.action).sort()).toEqual(["social.facebook.post", "social.google.post", "social.instagram.post"]);
    expect(rows.find((r) => r.channel === "facebook")!.externalUrl).toMatch(/^https:\/\/www\.facebook\.com\//);
  });

  it("nothing posts without an approval: drafts, skipped posts and an edit after approval never reach Meta or Google", async () => {
    const h = await postsHarness();
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [a, b] = await h.posts.list(SLUG);
    // Even a job queued by hand for an unapproved draft does nothing.
    await h.posts.enqueue(SLUG, a!.id, h.now());
    await ownerApprovePost(SLUG, { postId: b!.id, userId: OWNER, scheduledFor: null }, h.deps);
    await ownerEditPost(SLUG, { postId: b!.id, userId: OWNER, text: "Changed after approval.", photoMediaId: PHOTO }, h.deps);
    const out = await runSocialPublishing(h.publisher);
    expect(out).toMatchObject({ status: "ran", published: 0 });
    expect(h.meta.posts).toEqual([]);
    expect(h.google.writes.filter((w) => w.kind === "createPost")).toEqual([]);
    expect((await h.gbp.actions(SLUG)).filter((x) => x.class === "posts")).toEqual([]);
  });

  it("a scheduled post waits for its time", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    expect(await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: new Date(h.now().getTime() + 3600_000) }, h.deps)).toEqual({ ok: true, code: "scheduled" });
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 0 });
    h.advance(3600_000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
  });

  it("an outage is retried with backoff; after the last try the post shows failed with the reason, and the owner's retry posts it", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps);
    for (let i = 0; i < 4; i += 1) {
      h.meta.failNext("unavailable");
      expect(await runSocialPublishing(h.publisher)).toMatchObject({ retrying: 1 });
      expect((await h.posts.get(SLUG, fb!.id))!.status).toBe("approved");
      h.advance(3 * 3600_000);
    }
    h.meta.failNext("unavailable");
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1 });
    const failed = (await h.posts.get(SLUG, fb!.id))!;
    expect(failed).toMatchObject({ status: "failed", failure: "unavailable" });
    expect(RETRYABLE_FAILURES).toContain("unavailable");
    const view = await composerView(SLUG, h.deps);
    expect(view.kind === "ready" && view.history.map((p) => [p.status, p.failure])).toEqual([["failed", "unavailable"]]);
    expect(await ownerRetryPost(SLUG, { postId: fb!.id, userId: OWNER }, h.deps, RETRYABLE_FAILURES)).toEqual({ ok: true, code: "retrying" });
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect(h.meta.posts).toHaveLength(1);
  });

  it("a token Meta no longer accepts fails the post at once and marks the connection reconnect needed", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps);
    h.meta.revokePage("100200300400500");
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1 });
    expect((await h.posts.get(SLUG, fb!.id))!).toMatchObject({ status: "failed", failure: "reconnect_needed" });
    expect(socialStatusOf(await h.social.forTenant(SLUG))).toBe("reconnect_needed");
  });

  it("without a live posts grant nothing posts and the post fails as no_consent", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps);
    await h.gbp.revokeGrants(SLUG, ["posts"], h.now());
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1 });
    expect((await h.posts.get(SLUG, fb!.id))!.failure).toBe("no_consent");
    expect(h.meta.posts).toEqual([]);
  });

  it("a post that went out but whose action_log row did not save is failed as unrecorded, never retried, and raised", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps);
    const alerts: Record<string, string>[] = [];
    const broken = { ...h.gbp, logAction: async () => { throw new Error("insert failed"); } };
    expect(await runSocialPublishing({ ...h.publisher, gbp: broken, alert: (l) => alerts.push(l) })).toMatchObject({ failed: 1 });
    expect((await h.posts.get(SLUG, fb!.id))!.failure).toBe("unrecorded");
    expect(RETRYABLE_FAILURES).not.toContain("unrecorded");
    expect(await ownerRetryPost(SLUG, { postId: fb!.id, userId: OWNER }, h.deps, RETRYABLE_FAILURES)).toEqual({ ok: false, code: "invalid" });
    expect(alerts).toEqual([{ event: "social.post.unrecorded", tenantSlug: SLUG, postId: fb!.id, channel: "facebook", grantId: (await h.gbp.activeGrant(SLUG, "posts"))!.id }]);
    expect((await h.posts.get(SLUG, fb!.id))!.externalUrl).toMatch(/^https:\/\/www\.facebook\.com\//);
  });

  it("with SOCIAL_POSTING_LIVE off the job answers disabled and claims nothing", async () => {
    const h = await postsHarness();
    await onProductCreated(SLUG, PRODUCT, h.deps);
    for (const r of await h.posts.list(SLUG)) await ownerApprovePost(SLUG, { postId: r.id, userId: OWNER, scheduledFor: null }, h.deps);
    expect(await runSocialPublishing({ ...h.publisher, enabled: undefined })).toEqual({ status: "disabled" });
    expect((await h.posts.jobs(SLUG)).every((j) => j.status === "pending")).toBe(true);
    expect(h.meta.posts).toEqual([]);
  });
});

describe("the owner's acts are scoped to their tenant", () => {
  it("another tenant's post id is not found; skip and edit refuse after skip", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    expect(await ownerApprovePost("other-tenant", { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps)).toEqual({ ok: false, code: "not_found" });
    expect(await ownerSkipPost(SLUG, { postId: fb!.id, userId: OWNER }, h.deps)).toEqual({ ok: true, code: "skipped" });
    expect(await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps)).toEqual({ ok: false, code: "invalid" });
    expect(await ownerEditPost(SLUG, { postId: fb!.id, userId: OWNER, text: "x", photoMediaId: "not-a-photo" }, h.deps)).toEqual({ ok: false, code: "photo" });
    expect(KEY).toHaveLength(32);
  });
});

describe("no stuck posts, no double posts (Product's review on PR #189)", () => {
  async function approvedFacebook(opts: Parameters<typeof postsHarness>[0] = { google: false, instagram: false }) {
    const h = await postsHarness(opts);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [p] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: p!.id, userId: OWNER, scheduledFor: null }, h.deps);
    return { h, id: p!.id };
  }

  it("a send whose answer is lost is not posted again: the retry finds it on the Page and records it once", async () => {
    const { h, id } = await approvedFacebook();
    h.meta.loseNextAnswer();
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ retrying: 1 });
    expect(h.meta.posts).toHaveLength(1);
    const pending = (await h.posts.get(SLUG, id))!;
    expect(pending.publishKey).toBe(`${id}:facebook:${pending.approvedHash}`);
    expect(pending.sendStartedAt).not.toBeNull();
    h.advance(3 * 60_000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect(h.meta.posts).toHaveLength(1);
    expect(h.meta.calls.filter((c) => c === "publishPagePost")).toHaveLength(1);
    expect(h.meta.calls).toContain("findPagePost");
    const done = (await h.posts.get(SLUG, id))!;
    expect(done).toMatchObject({ status: "published", externalId: h.meta.posts[0]!.id });
    expect((await h.gbp.actions(SLUG)).filter((a) => a.class === "posts")).toHaveLength(1);
  });

  it("a retry whose earlier send did not go out asks first, finds nothing, and posts once", async () => {
    const { h, id } = await approvedFacebook();
    h.meta.failNext("unavailable");
    await runSocialPublishing(h.publisher);
    h.advance(3 * 60_000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect(h.meta.calls.filter((c) => c === "findPagePost")).toHaveLength(1);
    expect(h.meta.posts).toHaveLength(1);
    expect((await h.posts.get(SLUG, id))!.status).toBe("published");
  });

  it("a throttle is an answer: the retry sends without asking", async () => {
    const { h } = await approvedFacebook();
    h.meta.failNext("rate_limited");
    await runSocialPublishing(h.publisher);
    h.advance(3 * 60_000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect(h.meta.calls).not.toContain("findPagePost");
  });

  it("Google cannot be asked, so an uncertain Google send fails as uncertain, is never retried, and has no retry button", async () => {
    const { h, id } = await approvedFacebook({ facebook: false, instagram: false });
    h.google.failNext("unavailable");
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ retrying: 1 });
    h.advance(3 * 60_000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1 });
    expect((await h.posts.get(SLUG, id))!).toMatchObject({ status: "failed", failure: "uncertain" });
    expect(RETRYABLE_FAILURES).not.toContain("uncertain");
    expect(await ownerRetryPost(SLUG, { postId: id, userId: OWNER }, h.deps, RETRYABLE_FAILURES)).toEqual({ ok: false, code: "invalid" });
    expect(h.google.writes.filter((w) => w.kind === "createPost")).toHaveLength(0);
  });

  it("a post stuck in Posting after a run died goes back to retry; the retry asks the Page first and posts once", async () => {
    const { h, id } = await approvedFacebook();
    // A run claims the job and dies mid-send: the post is left in publishing, its job running.
    const [job] = await h.posts.claimDue(h.now(), 10);
    const stuck = { ...(await h.posts.get(SLUG, id))!, status: "publishing" as const, attempts: 1, publishKey: `${id}:facebook:x`, sendStartedAt: h.now(), updatedAt: h.now() };
    await h.posts.save({ ...stuck, publishKey: `${id}:facebook:${stuck.approvedHash}` });
    expect(job!.status).toBe("running");
    h.advance(STUCK_AFTER_MS - 1000);
    expect(await recoverStuckPosts(h.posts, h.now(), () => {})).toBe(0);
    h.advance(2000);
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 1 });
    expect(h.meta.calls).toContain("findPagePost");
    expect(h.meta.posts).toHaveLength(1);
    expect((await h.posts.get(SLUG, id))!.status).toBe("published");
  });

  it("a stuck post with no tries left, or on Google, fails as uncertain and is raised", async () => {
    const { h, id } = await approvedFacebook({ facebook: false, instagram: false });
    await h.posts.claimDue(h.now(), 10);
    const p = (await h.posts.get(SLUG, id))!;
    await h.posts.save({ ...p, status: "publishing", publishKey: `${id}:google:${p.approvedHash}`, sendStartedAt: h.now() });
    h.advance(STUCK_AFTER_MS + 1000);
    const alerts: Record<string, string>[] = [];
    expect(await recoverStuckPosts(h.posts, h.now(), (l) => alerts.push(l))).toBe(1);
    expect((await h.posts.get(SLUG, id))!).toMatchObject({ status: "failed", failure: "uncertain" });
    expect(alerts).toEqual([{ event: "social.post.uncertain", tenantSlug: SLUG, postId: id, channel: "google" }]);
  });
});

describe("compliance N1 on PR #189: the job checks the wording version", () => {
  it("a grant on older words posts nothing, owner-approved or not, and fails the post as no_consent", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: fb!.id, userId: OWNER, scheduledFor: null }, h.deps);
    // The wording moves on: only a grant on older words is left.
    await h.gbp.revokeGrants(SLUG, ["posts"], h.now());
    await h.gbp.grant({ tenantSlug: SLUG, class: "posts", grantedBy: OWNER, grantedAt: h.now(), method: "portal_toggle", evidence: "posts v0: older words" });
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ failed: 1, published: 0 });
    expect((await h.posts.get(SLUG, fb!.id))!).toMatchObject({ status: "failed", failure: "no_consent" });
    expect(h.meta.posts).toEqual([]);
    expect(h.meta.calls.filter((c) => c.startsWith("publish"))).toEqual([]);
  });
});


describe("a Google post with two connected locations (#655)", () => {
  async function twoLocations() {
    const h = await postsHarness({ facebook: false });
    const first = (await h.gbp.connections(SLUG))[0]!;
    const second = await h.gbp.saveConnection({ tenantSlug: SLUG, ref: { ...first.ref, locationId: "2" }, inviteId: "second", grantedAt: h.now() });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const post = (await h.posts.list(SLUG)).find((p) => p.channel === "google")!;
    await ownerApprovePost(SLUG, { postId: post.id, userId: OWNER, scheduledFor: null }, h.deps);
    const sent: string[] = [];
    const lines: Record<string, string>[] = [];
    /** Google, answering each call with the next queued failure, or a post. */
    const failures: (GbpError | null)[] = [];
    const google = {
      async createPost({ ref }: { ref: { locationId: string } }) {
        const failure = failures.shift();
        if (failure) throw failure;
        sent.push(ref.locationId);
        return { name: `locations/${ref.locationId}/localPosts/${sent.length}` };
      },
    };
    const run = () => runSocialPublishing({ ...h.publisher, google, log: (l) => lines.push(l), alert: () => {} });
    const results = () => lines.map((l) => [l.locationId, l.result]);
    const logged = async () => (await h.gbp.actions(SLUG)).filter((a) => a.action === "social.google.post").map((a) => (a.payload as { locationId: string }).locationId);
    return { h, post, first, second, sent, lines, failures, google, run, results, logged };
  }

  it("posts to every connected location, with an action_log row and a result for each", async () => {
    const t = await twoLocations();
    expect(await t.run()).toMatchObject({ published: 1, failed: 0 });
    expect(t.sent).toEqual([t.first.ref.locationId, "2"]);
    expect(await t.logged()).toEqual([t.first.ref.locationId, "2"]);
    expect(t.results()).toEqual([[t.first.ref.locationId, "published"], ["2", "published"]]);
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ status: "published" });
  });

  it("a throttle at one location is retried there only", async () => {
    const t = await twoLocations();
    t.failures.push(null, new GbpError("rate_limited", "slow down"));
    expect(await t.run()).toMatchObject({ retrying: 1 });
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ status: "approved", failure: "rate_limited" });
    t.h.advance(3 * 60_000);
    expect(await t.run()).toMatchObject({ published: 1 });
    expect(t.sent).toEqual([t.first.ref.locationId, "2"]);
    expect(t.results().slice(2)).toEqual([[t.first.ref.locationId, "already_published"], ["2", "published"]]);
  });

  it("an unanswered send at one location still posts to the other, and is never resent", async () => {
    const t = await twoLocations();
    t.failures.push(new GbpError("unavailable", "no answer"));
    expect(await t.run()).toMatchObject({ retrying: 1 });
    expect(t.sent).toEqual(["2"]);
    t.h.advance(3 * 60_000);
    expect(await t.run()).toMatchObject({ failed: 1 });
    expect(t.sent).toEqual(["2"]);
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ status: "failed", failure: "uncertain" });
  });

  it("an edited and re-approved post skips the location that already has it (#671)", async () => {
    const t = await twoLocations();
    t.failures.push(null, new GbpError("invalid_request", "refused"));
    expect(await t.run()).toMatchObject({ failed: 1 });
    await ownerEditPost(SLUG, { postId: t.post.id, userId: OWNER, text: `${t.post.text} Ask us today.`, photoMediaId: t.post.photoMediaId }, t.h.deps);
    expect(await ownerApprovePost(SLUG, { postId: t.post.id, userId: OWNER, scheduledFor: null }, t.h.deps)).toMatchObject({ ok: true });
    expect(await t.run()).toMatchObject({ published: 1 });
    expect(t.sent).toEqual([t.first.ref.locationId, "2"]);
  });

  it("Retry after a refused sign-in reaches the remaining location (#672)", async () => {
    const t = await twoLocations();
    t.failures.push(null, new GbpError("unauthorized", "sign in again"));
    expect(await t.run()).toMatchObject({ failed: 1 });
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ failure: "reconnect_needed" });
    expect(await ownerRetryPost(SLUG, { postId: t.post.id, userId: OWNER }, t.h.deps, RETRYABLE_FAILURES)).toMatchObject({ ok: true });
    expect(await t.run()).toMatchObject({ published: 1 });
    expect(t.sent).toEqual([t.first.ref.locationId, "2"]);
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ status: "published" });
  });

  it("an unreadable answer beside a refused sign-in is never resent blind", async () => {
    const t = await twoLocations();
    t.failures.push(new GbpError("unauthorized", "sign in again"), new GbpError("bad_response", "unreadable"));
    expect(await t.run()).toMatchObject({ failed: 1 });
    expect(await t.h.posts.get(SLUG, t.post.id)).toMatchObject({ status: "failed", failure: "rejected" });
    expect((await t.h.posts.get(SLUG, t.post.id))!.sendStartedAt).not.toBeNull();
  });

  it("a location disconnected while another posts gets nothing", async () => {
    const t = await twoLocations();
    const createPost = t.google.createPost;
    t.google.createPost = async (input) => {
      const out = await createPost(input);
      await t.h.gbp.revokeConnection(t.second.id, t.h.now());
      return out;
    };
    expect(await t.run()).toMatchObject({ published: 1 });
    expect(t.sent).toEqual([t.first.ref.locationId]);
    expect(t.results()[1]).toEqual(["2", "not_connected"]);
  });
});

describe("ADR-0062 N2: the claim's mode refuses early; a fresh read right before the send decides", () => {
  /** The store, counting postingMode reads, with the claimed jobs optionally rewritten. */
  function watchModeReads(posts: SocialPostsStore, override?: (job: ClaimedSocialPostJob) => ClaimedSocialPostJob) {
    const counter = { reads: 0 };
    const store: SocialPostsStore = {
      ...posts,
      postingMode: async (slug) => {
        counter.reads += 1;
        return posts.postingMode(slug);
      },
      claimDue: async (now, limit) => (await posts.claimDue(now, limit)).map(override ?? ((j) => j)),
    };
    return { store, counter };
  }

  const PIPE_WRAP = { id: "7d1e2c55-1111-4a2b-9c3d-000000000002", name: "Pipe wrap", photos: [], hidden: false } as const;

  it("claimDue returns each job with its tenant's mode and the switch that set it", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    const set = await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [job] = await h.posts.claimDue(h.now(), 10);
    expect(job!.postingMode).toMatchObject({ mode: "auto", changeId: set.ok ? set.change!.id : "missing" });
  });

  it("an auto approval posts after exactly one fresh read of the mode, right before the send", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const { store, counter } = watchModeReads(h.posts);
    expect(await runSocialPublishing({ ...h.publisher, posts: store })).toMatchObject({ published: 1, failed: 0 });
    expect(counter.reads).toBe(1);
    expect(h.meta.posts).toHaveLength(1);
  });

  it("a Google location disconnected after the claim gets no post: the connection is read right before the send", async () => {
    const h = await postsHarness({ facebook: false });
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const post = (await h.posts.list(SLUG)).find((p) => p.channel === "google")!;
    await ownerApprovePost(SLUG, { postId: post.id, userId: OWNER, scheduledFor: null }, h.deps);
    const connection = (await h.gbp.connections(SLUG))[0]!;
    // The connection alone goes, with the grant still on, so only the connection read can stop the send.
    const origin = async (slug: string) => {
      await h.gbp.revokeConnection(connection.id, h.now());
      return h.publisher.origin(slug);
    };
    expect(await runSocialPublishing({ ...h.publisher, origin })).toMatchObject({ published: 0, failed: 1 });
    expect(await h.posts.get(SLUG, post.id)).toMatchObject({ status: "failed", failure: "not_connected" });
    expect(h.google.writes.filter((w) => w.kind === "createPost")).toEqual([]);
  });

  it("a switch to approve-first seen by the claim refuses the auto approval early, even though the post still reads approved", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const [fb] = await h.posts.list(SLUG);
    // The claim read approve-first under its lock (a switch committed first); the post row was not yet swept back.
    const sawSwitch = (j: ClaimedSocialPostJob): ClaimedSocialPostJob => ({ ...j, postingMode: { mode: "approve", changeId: "a-later-switch", changedAt: h.now() } });
    const { store, counter } = watchModeReads(h.posts, sawSwitch);
    expect(await runSocialPublishing({ ...h.publisher, posts: store })).toMatchObject({ published: 0, skipped: 1 });
    expect(counter.reads).toBe(0);
    expect((await h.posts.get(SLUG, fb!.id))!).toMatchObject({ status: "drafted", approvalKind: null });
    expect(h.meta.posts).toEqual([]);
  });

  it("a switch to approve-first after the claim and after the publishing save stops the send; an owner-approved post in the same run still posts", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    // One owner-approved post, made while approve-first.
    await onProductCreated(SLUG, PIPE_WRAP, h.deps);
    const [owned] = await h.posts.list(SLUG);
    await ownerApprovePost(SLUG, { postId: owned!.id, userId: OWNER, scheduledFor: null }, h.deps);
    // Then auto-post on, and one auto-approved post.
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    const auto = (await h.posts.list(SLUG)).find((p) => p.approvalKind === "auto")!;
    expect(auto.status).toBe("approved");
    expect((await h.posts.jobs(SLUG)).filter((j) => j.status === "pending")).toHaveLength(2);

    // The owner turns auto-post off once the auto post is saved as publishing: after its claim, before its send.
    let switched = false;
    const origin = async (slug: string) => {
      if (!switched && (await h.posts.get(SLUG, auto.id))!.status === "publishing") {
        switched = true;
        expect(await setPostingMode(SLUG, { mode: "approve", by: { id: OWNER, kind: "owner" } }, h.deps)).toMatchObject({ ok: true });
      }
      return h.publisher.origin(slug);
    };
    expect(await runSocialPublishing({ ...h.publisher, origin })).toMatchObject({ published: 1, skipped: 1, failed: 0, retrying: 0 });
    expect(switched).toBe(true);

    // The auto post: nothing sent, no action_log row, back to the owner as a draft with the send stamp and key cleared.
    expect(await h.posts.get(SLUG, auto.id)).toMatchObject({ status: "drafted", approvalKind: null, approvedBy: null, sendStartedAt: null, publishKey: null, externalId: null });
    const autoJob = (await h.posts.jobs(SLUG)).find((j) => j.postId === auto.id)!;
    expect(autoJob).toMatchObject({ status: "done", lastError: null });
    const logs = (await h.gbp.actions(SLUG)).filter((a) => a.class === "posts");
    expect(logs).toHaveLength(1);
    expect(logs[0]!.target).toBe(owned!.id);
    // The owner-approved post went out, once.
    expect(h.meta.posts).toHaveLength(1);
    expect(await h.posts.get(SLUG, owned!.id)).toMatchObject({ status: "published", approvalKind: "owner" });
  });
});

describe("allowing posting again after a Google disconnect (#673)", () => {
  it("starts on approve-first, with unsent auto approvals back as drafts", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await onProductCreated(SLUG, PRODUCT, h.deps);
    expect((await h.posts.list(SLUG))[0]).toMatchObject({ status: "approved", approvalKind: "auto" });
    await disconnectManager(SLUG, { store: h.gbp, adapters: managerGoogle().adapters, now: h.now });
    expect(await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, h.deps)).toMatchObject({ ok: true });
    expect(await h.posts.postingMode(SLUG)).toMatchObject({ mode: "approve" });
    expect((await h.posts.list(SLUG))[0]).toMatchObject({ status: "drafted", approvalKind: null });
    expect(await runSocialPublishing(h.publisher)).toMatchObject({ published: 0 });
    expect(h.meta.posts).toEqual([]);
  });

  it("allowing posting that is already allowed leaves auto-post on", async () => {
    const h = await postsHarness({ google: false, instagram: false });
    await setPostingMode(SLUG, { mode: "auto", by: { id: OWNER, kind: "owner" } }, h.deps);
    await ownerAllowPosting(SLUG, { userId: OWNER, agreed: true }, h.deps);
    expect(await h.posts.postingMode(SLUG)).toMatchObject({ mode: "auto" });
  });
});
