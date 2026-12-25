import { describe, expect, it, vi } from "vitest";
import { LOCATIONS_LIVE } from "@/app/_lib/locations/flag";
import { noticeApproved } from "@/app/_lib/owner-notices/gate";
import { memoryReviewRepliesStore } from "@/app/_lib/review-replies/store";
import { REPLY_CONSENT_STATUS, REPLY_CONSENT_WORDING } from "@/app/_lib/review-replies/copy";
import { ownerReplyView, turnOffReplies, turnOnReplies } from "@/app/_lib/review-replies/owner";
import { REVIEW_REPLIES_LIVE } from "@/app/_lib/review-replies/flag";
import { socialPostingLive } from "@/app/_lib/social/flag";
import { POSTS_CONSENT_STATUS } from "@/app/_lib/social/post-copy";
import { GBP_TEST_SITES, gbpOn } from "@/app/_lib/test-site/switch";
import { GBP_CHANGE_NOTICE_APPROVED } from "@/lib/providers/email/gbp-change-notice";
import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";
import { REVIEW_REPLY_POSTED_NOTICE_APPROVED } from "@/lib/providers/email/review-reply-posted";
import { CONSENT_COPY_STATUS, GBP_CONSENT_WORDING } from "./consent";
import { GBP_ENABLED } from "./flag";
import { recordInviteSent } from "./manager";
import { MANAGER_COPY_STATUS } from "./manager-copy";
import { OWNER_CONTROLS_COPY_STATUS } from "./owner-controls-copy";
import { turnOffPermission } from "./permission-off";
import { permissionOnView, turnOnPermission, type NewGrant } from "./permission-on";
import { memoryGbpStore, type GbpStore } from "./store";
import { growthPlan, REF, SLUG } from "./testing";
import { ownerManagerView } from "./views";

/**
 * The wording marked approved on 2026-12-24 (docs/03), and the lock that stays:
 * no new grant for words that promise an email we may not send yet. Every
 * feature is switched on inside the test, with no override. Values are made up.
 */

const NOW = new Date("2026-12-24T12:00:00.000Z");
const OWNER = "owner:acct_owner";
const COMMAND = { state: "active", tier: "command" } as const;
const trades = async () => "trades_replacement";

async function connected(store: GbpStore) {
  const invite = await store.saveInvite({ tenantSlug: SLUG, invitedBy: OWNER, invitedAt: NOW });
  await store.saveConnection({ tenantSlug: SLUG, ref: REF, inviteId: invite.id, grantedAt: NOW });
  await store.updateInvite(invite.id, { state: "accepted", ref: REF, acceptedAt: NOW, updatedAt: NOW });
}

const grantOn = (store: GbpStore, cls: "profile_info" | "reviews") =>
  store.grant({ tenantSlug: SLUG, class: cls, grantedBy: OWNER, grantedAt: NOW, method: "portal_toggle", evidence: "on file" });

describe("what is approved, and what is not", () => {
  it("marks only the recorded wording", () => {
    expect([CONSENT_COPY_STATUS, REPLY_CONSENT_STATUS, OWNER_CONTROLS_COPY_STATUS]).toEqual(["approved", "approved", "approved"]);
    expect([POSTS_CONSENT_STATUS, MANAGER_COPY_STATUS]).toEqual(["draft_pending_compliance", "draft_pending_compliance"]);
  });

  it("pins the three consent texts exactly", () => {
    expect(GBP_CONSENT_WORDING).toEqual({
      profile_info:
        "Let CustomerReady change the phone number, hours and website link on the Google Business Profile I connect here, to match the facts I confirmed for my site. CustomerReady will change nothing else on the profile. If Google or I change one of these on Google, CustomerReady will ask me before changing it back. CustomerReady will email me within 48 hours of every change it makes. I can turn this off at any time from my account.",
      site_reviews:
        "Let CustomerReady show the reviews from the Google Business Profile I connect here on my website, newest first, with a link to all of them on Google. CustomerReady will not leave out a review because of its rating, and will not reply to any review for me. I can turn this off at any time from my account.",
    });
    expect(REPLY_CONSENT_WORDING).toBe(
      "Let CustomerReady draft a reply to each new review on the Google Business Profile I give CustomerReady manager access to. CustomerReady will post a reply on Google, in my business's name, only after I approve its exact words, and will never post a reply I have not approved or replace a reply already on Google. CustomerReady will email me within 48 hours of every reply it posts. I can turn this off at any time from my account.",
    );
  });

  it("switches nothing on and approves no email", () => {
    expect([GBP_ENABLED, REVIEW_REPLIES_LIVE, LOCATIONS_LIVE, socialPostingLive()]).toEqual([false, false, false, false]);
    expect(process.env[GBP_TEST_SITES]).toBeUndefined();
    expect(gbpOn("brendan-test-roofing", {})).toBe(false);
    expect([GBP_CHANGE_NOTICE_APPROVED, REVIEW_REPLY_POSTED_NOTICE_APPROVED, REVIEW_REPLY_DIGEST_APPROVED]).toEqual([false, false, false]);
    expect([noticeApproved("gbp_change"), noticeApproved("reply_posted")]).toEqual([false, false]);
  });
});

describe("profile changes wait for the change email", () => {
  const sent = (store: GbpStore, classes: ("profile_info" | "site_reviews")[]) =>
    recordInviteSent({ tenantSlug: SLUG, invitedBy: OWNER, classes }, { enabled: true, store, now: () => NOW, packOf: trades });

  it("refuses the invitation form with that box ticked, and writes nothing", async () => {
    const store = memoryGbpStore();
    expect(await sent(store, ["profile_info", "site_reviews"])).toEqual({ ok: false, reason: "copy_not_approved" });
    expect(await store.latestInvite(SLUG)).toBeNull();
    expect(await store.activeGrant(SLUG, "site_reviews")).toBeNull();
  });

  it("records website reviews, and leaves a profile grant already on file", async () => {
    const store = memoryGbpStore();
    const old = await grantOn(store, "profile_info");
    expect((await sent(store, ["site_reviews"])).ok).toBe(true);
    expect((await store.activeGrant(SLUG, "site_reviews"))?.evidence).toBe(GBP_CONSENT_WORDING.site_reviews);
    expect((await store.activeGrant(SLUG, "profile_info"))?.id).toBe(old.id);
  });

  it("offers only the website reviews box, and none to a health practice", async () => {
    const deps = { enabled: true, store: memoryGbpStore(), inviteEmail: "invite@example.com", connectAllowed: true };
    expect(await ownerManagerView(SLUG, { ...deps, packOf: trades })).toMatchObject({ kind: "ready", canConnect: true, classes: ["site_reviews"] });
    expect(await ownerManagerView(SLUG, { ...deps, packOf: async () => "medical_dental" })).toMatchObject({ kind: "ready", classes: [] });
  });

  it("neither offers nor accepts turning it on, and still turns a grant off", async () => {
    const store = memoryGbpStore();
    await connected(store);
    const record = vi.fn(async (row: NewGrant) => {
      await store.grant(row);
    });
    const deps = { enabled: true, store, planOf: growthPlan, packOf: trades, record, now: () => NOW };
    expect((await permissionOnView(SLUG, deps))!.off.map((p) => p.permission)).toEqual(["site_reviews"]);
    const ask = (permission: string) => turnOnPermission({ slug: SLUG, grantedBy: OWNER, permission, agreed: true }, deps);
    expect(await ask("profile_info")).toBe("copy_not_approved");
    expect(record).not.toHaveBeenCalled();
    expect(await ask("site_reviews")).toBe("on");

    await grantOn(store, "profile_info");
    expect((await permissionOnView(SLUG, deps))!.on).toContain("profile_info");
    await turnOffPermission(SLUG, "profile_info", { enabled: true, store, now: () => NOW });
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
  });
});

describe("replies wait for the reply-posted email", () => {
  async function setup() {
    const gbpStore = memoryGbpStore();
    await connected(gbpStore);
    return { enabled: true, gbpStore, replies: memoryReviewRepliesStore(), now: () => NOW, packOf: trades };
  }

  it("neither offers nor accepts turning replies on", async () => {
    const deps = await setup();
    expect(await ownerReplyView(SLUG, COMMAND, deps)).toEqual({ kind: "hidden" });
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, deps)).toBe("unavailable");
    expect(await deps.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
  });

  it("leaves a grant already on file, which still turns off", async () => {
    const deps = await setup();
    await grantOn(deps.gbpStore, "reviews");
    expect((await ownerReplyView(SLUG, COMMAND, deps)).kind).toBe("ready");
    expect(await turnOffReplies(SLUG, deps)).toBe("consent_off");
    expect(await deps.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
  });
});
