import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runGrowthReviewSync } from "@/app/_lib/gbp/review-refresh";
import { pollManagerInvitations, recordInviteSent } from "@/app/_lib/gbp/manager";
import { memoryGbpStore } from "@/app/_lib/gbp/store";
import { managerGoogle, namesOf, growthPlan } from "@/app/_lib/gbp/testing";
import { opsManagerView, ownerManagerView } from "@/app/_lib/gbp/views";
import { createDrafts } from "@/app/_lib/social/posts";
import { postsHarness, SLUG as OTHER } from "@/app/_lib/social/posts-testing";
import { runSocialPublishing } from "@/app/_lib/social/publisher";
import { GBP_TEST_SITES, gbpAnyOn, gbpOn, SOCIAL_TEST_SITES, socialAnyOn, socialOn, TEST_SITE_SLUGS } from "./switch";

/** Issue #675: the test site can be switched on alone; every other tenant stays off. */

const TEST = "brendan-test-roofing";
const invite = (tenantSlug: string) => ({ tenantSlug, invitedBy: "owner:acct_owner", classes: ["profile_info" as const], allowDraftCopy: true });

afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("is off for everyone by default", () => {
    for (const slug of [TEST, OTHER]) {
      expect(gbpOn(slug, {})).toBe(false);
      expect(socialOn(slug, {})).toBe(false);
    }
    expect(gbpAnyOn({})).toBe(false);
    expect(socialAnyOn({})).toBe(false);
  });

  it("an environment list cannot widen the code list", () => {
    expect([...TEST_SITE_SLUGS]).toEqual([TEST]);
    const env = { [GBP_TEST_SITES]: `${OTHER},*`, [SOCIAL_TEST_SITES]: OTHER };
    expect(gbpOn(OTHER, env)).toBe(false);
    expect(socialOn(OTHER, env)).toBe(false);
    expect(gbpAnyOn(env)).toBe(false);
    expect(socialAnyOn(env)).toBe(false);
  });

  it("turns on only the feature whose list names the test site", () => {
    const env = { [GBP_TEST_SITES]: ` ${OTHER}, ${TEST} ` };
    expect(gbpOn(TEST, env)).toBe(true);
    expect(gbpOn(OTHER, env)).toBe(false);
    expect(socialOn(TEST, env)).toBe(false);
  });

  it("no env file or deploy config sets either list", () => {
    const root = process.cwd();
    for (const name of readdirSync(root).filter((f) => f.startsWith(".env") || f === "vercel.json")) {
      expect(readFileSync(join(root, name), "utf8"), name).not.toMatch(/GBP_TEST_SITES|SOCIAL_TEST_SITES/);
    }
  });
});

describe("Google, switched on for the test site", () => {
  it("takes the test site's invitation and refuses another tenant's", async () => {
    vi.stubEnv(GBP_TEST_SITES, TEST);
    const store = memoryGbpStore();
    expect(await recordInviteSent(invite(TEST), { store })).toMatchObject({ ok: true });
    expect(await recordInviteSent(invite(OTHER), { store })).toEqual({ ok: false, reason: "disabled" });
    expect(await ownerManagerView(OTHER, { store, inviteEmail: "m@example.test", connectAllowed: true })).toEqual({ kind: "hidden" });
  });

  it("the poll never acts on another tenant's invitation", async () => {
    vi.stubEnv(GBP_TEST_SITES, TEST);
    const store = memoryGbpStore();
    await recordInviteSent(invite(OTHER), { store, enabled: true });
    const google = managerGoogle();
    const out = await pollManagerInvitations({ store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan });
    expect(out).toMatchObject({ status: "polled", accepted: 0, declined: 0 });
    expect((await store.invites()).map((i) => i.state)).toEqual(["invited"]);
  });

  it("the ops page lists the test site only", async () => {
    vi.stubEnv(GBP_TEST_SITES, TEST);
    const store = memoryGbpStore();
    await recordInviteSent(invite(OTHER), { store, enabled: true });
    await recordInviteSent(invite(TEST), { store });
    const view = await opsManagerView({ store });
    expect(view.kind === "rows" && view.rows.map((r) => r.tenantSlug)).toEqual([TEST]);
  });

  it("the review sweep skips every other tenant before reading its plan", async () => {
    vi.stubEnv(GBP_TEST_SITES, TEST);
    const store = memoryGbpStore();
    await recordInviteSent(invite(OTHER), { store, enabled: true });
    const [row] = await store.invites();
    vi.spyOn(store, "invites").mockResolvedValue([{ ...row!, state: "accepted" }]);
    const subscription = vi.fn();
    const out = await runGrowthReviewSync({ store: () => store, subscription, packOf: async () => null, gbp: () => { throw new Error("not built"); } });
    expect(out).toMatchObject({ status: "ran", connections: 0, failed: 0 });
    expect(subscription).not.toHaveBeenCalled();
  });
});

describe("social posting, switched on for the test site", () => {
  const draft = { subject: { source: "service" as const, name: "Drain cleaning", description: null }, sourceId: "drain-cleaning", path: "/services", photoMediaId: null };

  it("drafts for the test site and for no other tenant", async () => {
    vi.stubEnv(SOCIAL_TEST_SITES, TEST);
    const h = await postsHarness();
    const deps = { ...h.deps, enabled: undefined };
    expect(await createDrafts(OTHER, draft, deps)).toEqual({ kind: "disabled" });
    expect((await createDrafts(TEST, draft, deps)).kind).not.toBe("disabled");
    expect(await h.posts.list(OTHER)).toEqual([]);
  });

  it("the publishing run sends nothing for another tenant's due job", async () => {
    const h = await postsHarness();
    await createDrafts(OTHER, draft, h.deps);
    const [post] = await h.posts.list(OTHER);
    await h.posts.enqueue(OTHER, post!.id, h.now());
    vi.stubEnv(SOCIAL_TEST_SITES, TEST);
    const out = await runSocialPublishing({ ...h.publisher, enabled: undefined });
    expect(out).toEqual({ status: "ran", published: 0, retrying: 0, failed: 0, skipped: 1 });
    expect((await h.posts.list(OTHER)).map((p) => p.status)).not.toContain("published");
  });
});
