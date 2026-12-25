import { describe, expect, it, vi } from "vitest";
import { GBP_PURGE_DEPS, ownerItem } from "./switch-on-leftovers-testing";
import { runGbpPurge } from "@/app/api/cron/gbp-purge/handler";
import { inMemoryOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { drainOwnerNotices } from "@/app/_lib/owner-notices/drain";
import { memoryOutboxStore, type NoticeKind } from "@/app/_lib/owner-notices/outbox";
import { stampNotified } from "@/app/_lib/owner-notices/stamp";
import { recoveryEnv } from "@/app/_lib/review-replies/recovery-testing";
import { queuePosted } from "@/app/_lib/review-replies/recovery";
import { NOW } from "@/app/_lib/review-replies/testing";
import { memoryDriftItemStore, type DriftItemStore } from "./drift";
import { disconnectManager } from "./manager";
import { settleWriteByHand } from "./ops-settle-writes";
import { turnOffPermission } from "./permission-off";
import { connectedManager, SLUG } from "./testing";
import { memoryProfileWriteAttemptStore, postgresProfileWriteAttemptStore } from "./write-attempts";
import { postgresReplyAttemptStore } from "@/app/_lib/review-replies/attempts";
import { unembeddable } from "./switch-on-leftovers-testing";

/** Leftovers from the switch-on gaps (#64, #69). Fakes only; nothing here can reach Google. */

const outbox = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/app/_lib/owner-notices/wiring", async (original) => ({ ...(await original<object>()), appOutboxStore: () => outbox.store }));

const ALL_ON: Record<NoticeKind, boolean> = { gbp_change: true, reply_digest: true, reply_posted: true, reply_unconfirmed: true };

describe("a reply logged after its notice had already gone", () => {
  it("is stamped as notified by recovery, at the time the notice was sent", async () => {
    const store = memoryOutboxStore();
    outbox.store = store;
    let failing = true;
    const e = await recoveryEnv({ failLogAction: () => failing });
    const deps = { ...e.deps, notifyPosted: undefined };
    const { approveReply, postApprovedReplies } = await import("@/app/_lib/review-replies/owner");
    const { COMMAND, OWNER } = await import("@/app/_lib/review-replies/testing");
    expect(await approveReply(SLUG, COMMAND, { reviewId: `${SLUG}-r1`, text: e.text, userId: OWNER }, deps)).toBe("posted");
    // The notice goes while there is still no log row for it to stamp.
    const [row] = store.all();
    const sentAt = new Date(NOW.getTime() + 60_000);
    await store.markSent(row!.id, sentAt);
    await stampNotified(e.gbpStore, row!, sentAt);
    failing = false;
    e.clock.now = new Date(NOW.getTime() + 3_600_000);
    await postApprovedReplies(SLUG, COMMAND, deps);
    expect(await e.logged()).toMatchObject([{ notifiedAt: sentAt }]);
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
  });

  it("queuePosted says whether the notice already went", async () => {
    const store = memoryOutboxStore();
    outbox.store = store;
    expect(await queuePosted({}, SLUG, "r1", NOW)).toEqual({ sentAt: null });
    await store.markSent(store.all()[0]!.id, NOW);
    expect(await queuePosted({}, SLUG, "r1", NOW)).toEqual({ sentAt: NOW });
    outbox.store = null;
    expect(await queuePosted({}, SLUG, "r1", NOW)).toBe(false);
  });
});

describe("a digest held while the business has no type", () => {
  it("stays queued and is not sent, up to the attempt cap", async () => {
    const store = memoryOutboxStore();
    await store.enqueue({ tenantSlug: SLUG, dedupeKey: "d-1", now: NOW, payload: { kind: "reply_digest", count: 2 } });
    const send = vi.fn();
    const run = () => drainOwnerNotices({ store, approved: ALL_ON, sender: () => ({ kind: "transactional", send }) as never, ownerAddress: async () => "owner@example.com", businessName: async () => "Example", accountUrl: () => "https://customerready.example/account", waitingDrafts: async () => "no_type", now: () => NOW, log: () => {} });
    expect(await run()).toMatchObject({ sent: 0, failed: 1, gaveUp: 0 });
    expect(store.all()[0]).toMatchObject({ lastError: "no_type", gaveUpAt: null, sentAt: null });
    for (let i = 1; i < 72; i++) await run();
    expect(store.all()[0]!.gaveUpAt).toEqual(NOW);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("profile changes turned off when the items cannot be deleted", () => {
  it("still answers off, tells ops, and the nightly purge removes them", async () => {
    const { store } = await connectedManager({ now: NOW });
    const items = memoryDriftItemStore();
    await ownerItem(items, SLUG, NOW);
    const broken: DriftItemStore = { ...items, deleteFor: async () => Promise.reject(new Error("down")) };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await turnOffPermission(SLUG, "profile_info", { store, items: broken, now: () => NOW })).toBe("off");
    expect(log.mock.calls.join()).toContain("gbp.drift.delete_failed");
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();

    // While the delete still fails the run says so.
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, broken, NOW))).toEqual({ status: "failed" });
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, items, NOW))).toMatchObject({ status: "purged" });
    expect(items.all()).toEqual([]);
    log.mockRestore();
  });

  it("the nightly purge keeps the recent items of a tenant still turned on", async () => {
    const { store } = await connectedManager({ now: NOW });
    const items = memoryDriftItemStore();
    await ownerItem(items, SLUG, NOW);
    await runGbpPurge(GBP_PURGE_DEPS(store, items, NOW));
    expect(items.all()).toHaveLength(1);
  });
});

describe("disconnecting Google", () => {
  it("clears the site cache, and a failed clear does not undo it", async () => {
    const { store, google } = await connectedManager({ now: NOW });
    const purgeTag = vi.fn(async () => Promise.reject(new Error("cdn down")));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await disconnectManager(SLUG, { store, adapters: google.adapters, now: () => NOW, purgeTag, items: null });
    expect(result).toMatchObject({ ok: true, state: "removed" });
    expect(purgeTag).toHaveBeenCalledWith(`tenant:${SLUG}`);
    expect((await store.connections(SLUG)).every((c) => c.revokedAt)).toBe(true);
    log.mockRestore();
  });
});

describe("profile-writes without migration 0091", () => {
  it.each(["list", "written", "not-written"])("%s says the table is missing and exits non-zero", async (verb) => {
    const { store } = await connectedManager({ now: NOW });
    const attempts = { ...memoryProfileWriteAttemptStore(), tableExists: async () => false };
    const lines: string[] = [];
    const code = await settleWriteByHand([verb, SLUG], { gbpStore: store, attempts, accounts: inMemoryOpsAccounts(), out: (l) => void lines.push(l) });
    expect(code).toBe(1);
    expect(lines).toEqual(["the profile write table is missing (migration 0091 is not applied); nothing changed"]);
  });
});

describe("a missing table on PostgREST 12, which answers the embedded read with PGRST200", () => {
  it("reads as no open profile write, and writes are still refused", async () => {
    const attempts = postgresProfileWriteAttemptStore(unembeddable("missing"));
    expect(await attempts.all()).toEqual([]);
    expect(await attempts.check(SLUG, "1")).toBe("no_table");
    await expect(attempts.open({ attemptId: "a", tenantSlug: SLUG, locationId: "1", connectionId: "c", grantId: "g", changes: [], attemptedAt: NOW.toISOString() })).rejects.toThrow("42P01");
  });

  it("reads as no tenant with an open reply", async () => {
    expect(await postgresReplyAttemptStore(unembeddable("missing")).tenants()).toEqual([]);
  });

  it("still fails when the table is there and the relationship is broken", async () => {
    await expect(postgresProfileWriteAttemptStore(unembeddable("present")).all()).rejects.toThrow("PGRST200");
    await expect(postgresReplyAttemptStore(unembeddable("present")).tenants()).rejects.toThrow("PGRST200");
  });
});

describe("items of a disconnected location while another location keeps the permission", () => {
  const two = async () => {
    const { store } = await connectedManager({ now: NOW });
    const [first] = await store.connections(SLUG);
    await store.saveConnection({ ...first!, ref: { ...first!.ref, locationId: "2" } });
    await store.revokeConnection(first!.id, NOW);
    const items = memoryDriftItemStore();
    for (const locationId of [first!.ref.locationId, "2"]) await items.open({ tenantSlug: SLUG, locationId, planId: "a".repeat(64), changes: [], openedAt: NOW });
    await items.open({ tenantSlug: "other-tenant", locationId: first!.ref.locationId, planId: "a".repeat(64), changes: [], openedAt: NOW });
    return { store, items };
  };

  it("are removed by the nightly purge, with those of a tenant that has no permission", async () => {
    const { store, items } = await two();
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, items, NOW))).toMatchObject({ status: "purged" });
    expect(items.all().map((i) => `${i.tenantSlug}/${i.locationId}`)).toEqual([`${SLUG}/2`]);
  });

  it("do not fail the run without migration 0075, and any other failure does", async () => {
    const { store, items } = await two();
    const failing = (code: string): DriftItemStore => ({ ...items, deleteFor: async () => Promise.reject(Object.assign(new Error(code), { code })) });
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, failing("42P01"), NOW))).toMatchObject({ status: "purged" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, failing("57014"), NOW))).toEqual({ status: "failed" });
    log.mockRestore();
  });
});

describe("items the nightly purge finds without an invitation or a connection", () => {
  const item = (items: ReturnType<typeof memoryDriftItemStore>, tenantSlug: string, locationId: string) =>
    items.open({ tenantSlug, locationId, planId: "a".repeat(64), changes: [], openedAt: NOW });

  it("removes a location with no connection record and a tenant with no permission, keeps the live one, and counts them", async () => {
    const { store } = await connectedManager({ now: NOW });
    const [live] = await store.connections(SLUG);
    const items = memoryDriftItemStore();
    await item(items, SLUG, live!.ref.locationId);
    await item(items, SLUG, "never-connected");
    await item(items, "never-invited", live!.ref.locationId);
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, items, NOW))).toMatchObject({ status: "purged", driftItems: 2 });
    expect(items.all().map((i) => `${i.tenantSlug}/${i.locationId}`)).toEqual([`${SLUG}/${live!.ref.locationId}`]);
  });

  it("fails the run when the held items cannot be listed, and not for a missing table", async () => {
    const { store } = await connectedManager({ now: NOW });
    const items = memoryDriftItemStore();
    const listing = (code: string): DriftItemStore => ({ ...items, held: async () => Promise.reject(Object.assign(new Error(code), { code })) });
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, listing("42P01"), NOW))).toMatchObject({ status: "purged" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runGbpPurge(GBP_PURGE_DEPS(store, listing("57014"), NOW))).toEqual({ status: "failed" });
    log.mockRestore();
  });
});
