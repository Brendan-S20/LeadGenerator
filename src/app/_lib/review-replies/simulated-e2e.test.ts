import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { pollManagerInvitations, retryManagerRemovals } from "@/app/_lib/gbp/manager";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { postgresGbpStore } from "@/app/_lib/gbp/store-postgres";
import { BUSINESS_NAME, managerGoogle, MANAGER_ACCOUNT, namesOf, REF, SLUG, growthPlan, reviewPage } from "@/app/_lib/gbp/testing";
import { ownerManagerView } from "@/app/_lib/gbp/views";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { handleGbpManagerCron } from "@/app/api/cron/gbp-manager/handler";
import { handleReviewDraftsCron } from "@/app/api/cron/review-drafts/handler";
import { handleReviewPostsCron } from "@/app/api/cron/review-posts/handler";
import { GbpManagerSection } from "@/app/control/account/gbp-manager";
import { gbpInviteSentAction } from "@/app/control/account/gbp-manager-actions";
import { approveReplyAction, turnOnRepliesAction } from "@/app/control/account/review-reply-actions";
import { ReviewRepliesSection } from "@/app/control/account/review-replies";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { defaultReviewDraftBatchDeps, runReviewDraftBatch } from "./batch";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { approveReply, ownerReplyView, postApprovedReplies, type OwnerReplyDeps } from "./owner";
import { defaultReviewPostBatchDeps, runReviewPostBatch } from "./post-batch";
import { memoryReviewRepliesStore, type ReviewRepliesStore } from "./store";
import { postgresReviewRepliesStore } from "./store-postgres";
import { listDraftTenants } from "./tenants";

/**
 * Issue #468 (#64, #69): the whole path, simulated. The owner connects their
 * Google profile, the daily jobs accept the invitation, sync the reviews and
 * draft replies, the owner approves on /account, and the reply posts through
 * a fake Google.
 *
 * Google is `managerGoogle()`: the in-memory Business Profile fakes. `fetch`
 * throws for any host but the scratch database's loopback, so no call can
 * leave the machine. No sender is given to the drafting run, so no email.
 *
 * Both flags stay false. The steps are switched on only through the existing
 * test seams (`enabled`, `draftsEnabled`, `publishEnabled`, `allowDraftCopy`),
 * and the first case shows the same entry points refuse without them.
 *
 * The owner's steps go through the real /account server actions, submitting
 * what the real sections render. The actions take no dependencies, so the
 * wrappers below hand the library calls under them the same test seams; the
 * session, the plan read and `redirect` are mocked. `page.tsx` is not run.
 *
 * Run twice: on the memory stores (always), and on the postgres stores over a
 * scratch cluster with every migration applied (skips loudly without one).
 */

/** What the /account actions get while a case has them switched on. Null is the app as shipped. */
const account = vi.hoisted(() => ({
  gbpStore: null as null | import("@/app/_lib/gbp/store").GbpStore,
  owner: null as null | import("./owner").OwnerReplyDeps,
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "woodward-plumbing", accountId: "acct-owner-1", email: "owner@woodward.test" }),
}));
vi.mock("@/app/_lib/billing/store", async (original) => ({
  ...(await original<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async () => ({ state: "active", tier: "command" }),
}));
vi.mock("@/app/_lib/gbp/wiring", async (original) => ({
  ...(await original<typeof import("@/app/_lib/gbp/wiring")>()),
  appGbpStore: () => account.gbpStore,
}));
vi.mock("@/app/_lib/gbp/manager", async (original) => {
  const real = await original<typeof import("@/app/_lib/gbp/manager")>();
  // The server action's entry point: the plan check runs for real, over the mocked subscription.
  const recordOwnerInvite: typeof real.recordOwnerInvite = (input, deps) =>
    account.owner ? real.recordOwnerInvite({ ...input, allowDraftCopy: true }, { ...deps, enabled: true, packOf: async () => PACK } as typeof deps) : real.recordOwnerInvite(input, deps);
  return { ...real, recordOwnerInvite };
});
vi.mock("@/app/_lib/review-replies/owner", async (original) => {
  const real = await original<typeof import("./owner")>();
  const approveReply: typeof real.approveReply = (slug, sub, input, deps) => real.approveReply(slug, sub, input, deps ?? account.owner ?? undefined);
  const turnOnReplies: typeof real.turnOnReplies = (slug, sub, input, deps) => real.turnOnReplies(slug, sub, input, deps ?? account.owner ?? undefined);
  return { ...real, approveReply, turnOnReplies };
});

const config = requireScratchOrAnnounceSkip("app/_lib/review-replies/simulated-e2e.test.ts");

const OWNER = "acct-owner-1";
const SECRET = "test-cron-secret";
const AUTH = `Bearer ${SECRET}`;
const ENV = { CRON_SECRET: SECRET };
const INVITE_EMAIL = "manager@customerready.test";
const COMMAND = { state: "active", tier: "command", ownerEmail: "owner@woodward.test" } as const;
const PACK = "trades_replacement";
const noop = async () => {};

const realFetch = globalThis.fetch;
const outbound: string[] = [];
beforeEach(() => {
  outbound.length = 0;
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    outbound.push(url.host);
    throw new Error("the simulated run reaches nothing outside this machine");
  }) as typeof fetch);
});
afterEach(() => {
  account.gbpStore = null;
  account.owner = null;
  expect(outbound).toEqual([]);
});
afterAll(() => vi.unstubAllGlobals());

interface Stores {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
}

const repliesHtml = async (deps: OwnerReplyDeps) =>
  renderToStaticMarkup(
    createElement(ReviewRepliesSection, {
      view: await ownerReplyView(SLUG, COMMAND, deps),
      saveAction: noop,
      approveAction: noop,
      skipAction: noop,
      turnOnAction: noop,
      turnOffAction: noop,
      timeZone: "America/Detroit",
    }),
  );

/** What each pending form on /account would submit: the review id and the text in its box. */
function pendingForms(html: string): { reviewId: string; seen: string; text: string }[] {
  const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [...html.matchAll(/name="review" value="([^"]+)"\/><input type="hidden" name="seen" value="([^"]+)"\/><label[\s\S]*?<textarea[^>]*>([\s\S]*?)<\/textarea>/g)].map((m) => ({ reviewId: unescape(m[1]!), seen: m[2]!, text: unescape(m[3]!) }));
}

/** Submit one of the owner's forms to its server action and return where it sends them. */
async function submit(action: (formData: FormData) => Promise<void>, fields: Record<string, string | string[]>): Promise<string> {
  const formData = new FormData();
  for (const [name, values] of Object.entries(fields)) for (const value of [values].flat()) formData.append(name, value);
  return action(formData).then(
    () => "no redirect",
    (error: { to?: string }) => {
      if (error.to === undefined) throw error;
      return error.to;
    },
  );
}

/** Connect, sync and draft, up to the point where the owner has replies waiting on /account. */
async function toWaitingDrafts({ gbpStore, replies }: Stores) {
  const google = managerGoogle();
  // The postgres cache refuses a row dated in the past of the database's own clock, so the run is dated now.
  const now = () => new Date();
  const log: string[] = [];
  const managerView = async () =>
    renderToStaticMarkup(
      createElement(GbpManagerSection, {
        view: await ownerManagerView(SLUG, { enabled: true, store: gbpStore, inviteEmail: INVITE_EMAIL, connectAllowed: true, allowDraftCopy: true, packOf: async () => PACK }),
        sentAction: noop,
        removeAction: noop,
      }),
    );

  // 1. The owner invites us as Manager on Google, then says so on /account.
  const before = await managerView();
  expect(before).toContain(INVITE_EMAIL);
  expect(before).toContain('value="profile_info"');
  expect(before).toContain('value="site_reviews"');
  const owner: OwnerReplyDeps = { enabled: true, publishEnabled: false, gbpStore, replies, now, packOf: async () => PACK, allowDraftCopy: true };
  account.gbpStore = gbpStore;
  account.owner = owner;
  expect(await submit(gbpInviteSentAction, { class: ["profile_info", "site_reviews"] })).toBe("/account?gbp=sent#gbp");

  // 2. The daily manager job accepts the invitation and records the connection.
  const managed = await handleGbpManagerCron(AUTH, {
    env: ENV,
    backend: () => "postgres",
    store: () => gbpStore,
    now,
    poll: (store, at) => pollManagerInvitations({ enabled: true, store, now: at, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan }),
    retry: (store, at) => retryManagerRemovals({ store, now: at, adapters: google.adapters }),
    sender: () => null,
    log: (line) => log.push(line),
  });
  expect(managed.status).toBe(200);
  expect(await managed.json()).toMatchObject({ status: "ran", poll: { status: "polled", accepted: 1 }, alert: { status: "none_pending" } });
  const connections = await gbpStore.connections(SLUG);
  expect(connections).toHaveLength(1);
  expect(connections[0]!.ref).toEqual({ accountId: MANAGER_ACCOUNT, locationId: REF.locationId });

  // The daily draft job, with the same tenant listing production uses.
  const draftCron = async () => {
    const res = await handleReviewDraftsCron(AUTH, {
      env: ENV,
      run: () =>
        runReviewDraftBatch({
          enabled: true,
          draftsEnabled: true,
          store: () => gbpStore,
          replies: () => replies,
          tenants: () =>
            listDraftTenants({
              slugs: async () => [SLUG],
              subscription: async () => COMMAND,
              ownerAddress: async () => COMMAND.ownerEmail,
              prospect: async () => ({ vertical: PACK, facts: { displayName: BUSINESS_NAME, services: [] } as never }),
              packOf: async () => PACK,
              accountUrl: "https://customerready.test/account",
            }),
          gbp: () => google.gbp,
          now,
        }),
    });
    expect(res.status).toBe(200);
    return res.json();
  };

  // 3. Reviews sync, but nothing is drafted until the owner turns drafted replies on (INV-1).
  expect(await draftCron()).toMatchObject({ connections: 1, synced: 1, drafted: 0, refused: 1, failed: 0, deferred: 0 });
  expect(await gbpStore.reviews(connections[0]!.id)).toHaveLength(4);
  expect(await repliesHtml(owner)).toContain("Turn on drafted replies");
  expect(await submit(turnOnRepliesAction, { consent: "yes" })).toBe("/account?replies=consent_on#replies");

  // 4. Only reviews posted after the owner turned replies on are drafted, so these are dated after it.
  const page = reviewPage();
  const postedAt = new Date(Date.now() + 1_000);
  google.gbp.setReviews(connections[0]!.ref, { ...page, reviews: page.reviews.map((r) => ({ ...r, createdAt: postedAt })) });
  // The next run drafts one reply for each of the three reviews with no reply on Google.
  expect(await draftCron()).toMatchObject({ connections: 1, synced: 1, drafted: 3, refused: 0, failed: 0, deferred: 0 });
  const forms = pendingForms(await repliesHtml(owner));
  expect(forms.map((f) => f.reviewId).sort()).toEqual(["r2", "r3", "r4"]);
  expect(google.gbp.writes).toEqual([]);

  /** The daily post job. */
  const postCron = async () => {
    const res = await handleReviewPostsCron(AUTH, {
      env: ENV,
      run: () =>
        runReviewPostBatch({
          enabled: true,
          tenants: async () => [SLUG],
          subscription: async () => COMMAND,
          post: (slug, subscription) => postApprovedReplies(slug, subscription, { ...owner, publishEnabled: true, gbp: google.gbp }),
        }),
    });
    return { code: res.status, body: await res.json() };
  };

  const form = forms.find((f) => f.reviewId === "r2")!;
  const posting: OwnerReplyDeps = { ...owner, publishEnabled: true, gbp: google.gbp };
  /** The Approve button under the 2-star review, with publishing switched on for this test. */
  const approve = (deps: OwnerReplyDeps = posting) => {
    account.owner = deps;
    return submit(approveReplyAction, { review: form.reviewId, seen: form.seen, text: form.text });
  };
  return { google, owner, approve, form, draftCron, postCron, log };
}

/** One reply on the fake Google, the approved words, under a live consent grant, with its action_log row. */
async function expectOnePost(run: Awaited<ReturnType<typeof toWaitingDrafts>>, { gbpStore, replies }: Stores) {
  const grant = await gbpStore.activeGrant(SLUG, "reviews");
  expect(run.google.gbp.writes).toEqual([
    { kind: "replyToReview", ref: { accountId: MANAGER_ACCOUNT, locationId: REF.locationId }, reviewId: "r2", body: run.form.text, consentGrantId: grant!.id },
  ]);
  const row = (await replies.get(SLUG, "r2"))!;
  expect(row).toMatchObject({ status: "published", approvedBy: OWNER, text: run.form.text });
  expect(row.actionLogId).not.toBeNull();
  expect(row.publishedAt).not.toBeNull();
  expect(await repliesHtml(run.owner)).toContain("A Google user: posted ");
  expect(run.google.http).toEqual([]);
  expect(run.log).toEqual([]);
}

function journey(stores: () => Promise<Stores>) {
  it("connect, sync, draft, approve on /account, post to the fake Google", async () => {
    const s = await stores();
    const run = await toWaitingDrafts(s);

    expect(await run.approve()).toBe("/account?replies=posted#replies");
    await expectOnePost(run, s);

    // Neither daily job posts it again or drafts over it.
    expect(await run.postCron()).toEqual({ code: 200, body: { status: "ran", tenants: 1, posted: 0, refused: 0, failed: 0, deferred: 0 } });
    expect(await run.draftCron()).toMatchObject({ drafted: 0, failed: 0 });
    expect(run.google.gbp.writes).toHaveLength(1);
  });

  it("Google refuses the post: the approval is kept and the daily post job sends it once", async () => {
    const s = await stores();
    const run = await toWaitingDrafts(s);

    run.google.gbp.failNext("unavailable");
    expect(await run.approve()).toBe("/account?replies=post_failed#replies");
    expect(run.google.gbp.writes).toEqual([]);
    expect(await s.replies.get(SLUG, "r2")).toMatchObject({ status: "approved", approvedBy: OWNER, publishedAt: null, actionLogId: null });

    expect(await run.postCron()).toEqual({ code: 200, body: { status: "ran", tenants: 1, posted: 1, refused: 0, failed: 0, deferred: 0 } });
    await expectOnePost(run, s);
  });

  it("an approval with publishing off is stored and nothing reaches Google", async () => {
    const s = await stores();
    const run = await toWaitingDrafts(s);

    // No `publishEnabled`: the two code flags decide, even with a poster in hand.
    expect(await run.approve({ ...run.owner, publishEnabled: undefined, gbp: run.google.gbp })).toBe("/account?replies=approved#replies");
    expect(run.google.gbp.writes).toEqual([]);
    expect(await s.replies.get(SLUG, "r2")).toMatchObject({ status: "approved", publishedAt: null });
  });
}

describe("simulated Google profile and review replies: flags as shipped", () => {
  it("every step refuses without a test seam", async () => {
    expect(GBP_ENABLED).toBe(false);
    expect(REVIEW_REPLIES_LIVE).toBe(false);
    const store = memoryGbpStore();
    const replies = memoryReviewRepliesStore();
    account.gbpStore = store;
    expect(await submit(gbpInviteSentAction, { class: ["site_reviews"] })).toBe("/account?gbp=disabled#gbp");
    expect(await submit(turnOnRepliesAction, { consent: "yes" })).toBe("/account?replies=unavailable#replies");
    expect(await submit(approveReplyAction, { review: "r2", text: "Thank you." })).toBe("/account?replies=unavailable#replies");
    expect(await store.latestInvite(SLUG)).toBeNull();
    expect(await pollManagerInvitations({ store, businessNameOf: namesOf(), planOf: growthPlan })).toEqual({ status: "disabled" });
    expect(await runReviewDraftBatch(defaultReviewDraftBatchDeps())).toEqual({ status: "off" });
    expect(await runReviewPostBatch(defaultReviewPostBatchDeps())).toEqual({ status: "off" });
    expect(await approveReply(SLUG, COMMAND, { reviewId: "r2", text: "Thank you.", userId: OWNER }, { gbpStore: store, replies })).toBe("unavailable");
    expect(await repliesHtml({ gbpStore: store, replies })).toBe("");
    expect(await ownerManagerView(SLUG, { store, inviteEmail: INVITE_EMAIL, connectAllowed: true })).toEqual({ kind: "hidden" });
  });
});

describe("simulated Google profile and review replies: memory stores", () => {
  journey(async () => ({ gbpStore: memoryGbpStore(), replies: memoryReviewRepliesStore() }));
});

describe.skipIf(!config)("simulated Google profile and review replies: scratch Postgres stores", () => {
  const stack = useScratchStack(config);
  journey(async () => {
    const s = stack();
    // The reset between tests keeps organizations, so each case names its own.
    const org = `Org ${randomUUID()}`;
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${SLUG}' from organizations where name = '${org}';`);
    const helpers = pgHelpersOf(s.db)!;
    return { gbpStore: postgresGbpStore(helpers), replies: postgresReviewRepliesStore(helpers) };
  });
});
