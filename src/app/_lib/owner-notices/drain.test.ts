import { describe, expect, it, vi } from "vitest";
import { GBP_CHANGE_NOTICE_APPROVED, REVIEW_REPLY_POSTED_NOTICE_APPROVED } from "@/lib/providers/email";
import { REVIEW_REPLY_DIGEST_APPROVED } from "@/lib/providers/email/review-reply-drafts";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import type { EmailMessage } from "@/lib/providers/email/templates";
import type { TransactionalEmail } from "@/lib/providers/types";
import { SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { drainOwnerNotices, type DrainDeps } from "./drain";
import { enqueueNotice, memoryOutboxStore, NOTICE_MAX_ATTEMPTS, type EnqueueInput, type NoticeKind, type OutboxStore } from "./outbox";

/**
 * Issues #64 and #69: the durable owner notices. The first group pins that
 * with every approval constant at its shipped value (false) NOTHING is sent;
 * the rest run with the constants overridden, in tests only.
 */

const NOW = new Date("2026-12-19T15:00:00Z");
const SLUG = "example-roofing";
const ENV = { NORTHLIGHT_REPLY_TO: "watched@customerready.test" };
const ALL_ON: Record<NoticeKind, boolean> = { gbp_change: true, reply_digest: true, reply_posted: true, reply_unconfirmed: true };

const change = (key = "act-1"): EnqueueInput => ({
  tenantSlug: SLUG,
  dedupeKey: key,
  now: NOW,
  payload: { kind: "gbp_change", actionId: key, changedAt: NOW.toISOString(), changes: [{ field: "phone", label: "Phone number", after: "313-555-0142" }] },
});
const digest = (key = "d-1"): EnqueueInput => ({ tenantSlug: SLUG, dedupeKey: key, now: NOW, payload: { kind: "reply_digest", count: 2 } });
const posted = (key = "p-1"): EnqueueInput => ({ tenantSlug: SLUG, dedupeKey: key, now: NOW, payload: { kind: "reply_posted", postedAt: NOW.toISOString() } });

function setup(over: Partial<DrainDeps> = {}) {
  const store = memoryOutboxStore();
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const sender = { kind: "transactional", send: vi.fn(async (m: EmailMessage) => void sent.push(m)) } as unknown as TransactionalEmail;
  const senderBuilt = vi.fn(() => sender);
  const ownerAddress = vi.fn(async () => "owner@example.com" as string | null);
  const deps: DrainDeps = {
    store,
    sender: senderBuilt,
    ownerAddress,
    businessName: async () => "Example Roofing",
    accountUrl: () => "https://customerready.example/account",
    waitingDrafts: async () => 2,
    now: () => NOW,
    log: (l) => void logs.push(l),
    env: ENV,
    ...over,
  };
  return { store, deps, sent, logs, senderBuilt, ownerAddress, sender };
}

describe("with the shipped approval constants (all false) nothing sends", () => {
  it("the constants are false", () => {
    expect(GBP_CHANGE_NOTICE_APPROVED).toBe(false);
    expect(REVIEW_REPLY_DIGEST_APPROVED).toBe(false);
    expect(REVIEW_REPLY_POSTED_NOTICE_APPROVED).toBe(false);
  });

  it("holds every kind: no sender built, no address read, no attempt counted, rows untouched", async () => {
    const { store, deps, sent, senderBuilt, ownerAddress } = setup();
    for (const e of [change(), digest(), posted()]) await store.enqueue(e);
    const before = store.all();
    expect(await drainOwnerNotices(deps)).toEqual({ status: "ran", sent: 0, held: 3, failed: 0, gaveUp: 0, overdue: 0 });
    expect(sent).toEqual([]);
    expect(senderBuilt).not.toHaveBeenCalled();
    expect(ownerAddress).not.toHaveBeenCalled();
    expect(store.all()).toEqual(before);
  });

  it("does not count held rows past 48 hours as overdue (waiting on an approval is not a missed promise), still sending nothing", async () => {
    const { store, deps, sent } = setup({ now: () => new Date(NOW.getTime() + 49 * 3600_000) });
    await store.enqueue(change());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, held: 1, overdue: 0 });
    expect(sent).toEqual([]);
  });

  it("counts an approved kind's unsent row past 48 hours as overdue, and not a held kind's beside it", async () => {
    const { store, deps } = setup({
      now: () => new Date(NOW.getTime() + 49 * 3600_000),
      approved: { ...ALL_ON, reply_digest: false },
      sender: () => ({ send: async () => { throw new Error("down"); } }) as never,
    });
    await store.enqueue(change());
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ held: 1, failed: 1, overdue: 1 });
  });

  it("even with the drain's gate opened for tests, the real provider still refuses each template with notice_unapproved", async () => {
    const email = fakeTransactionalEmailProvider({ env: ENV });
    const { store, deps } = setup({ sender: () => email, approved: ALL_ON });
    for (const e of [change(), digest(), posted()]) await store.enqueue(e);
    const r = await drainOwnerNotices(deps);
    expect(r).toMatchObject({ sent: 0, failed: 3 });
    expect(store.all().map((x) => [x.kind, x.lastError, x.sentAt])).toEqual([
      ["gbp_change", "notice_unapproved", null],
      ["reply_digest", "notice_unapproved", null],
      ["reply_posted", "notice_unapproved", null],
    ]);
  });
});

describe("with a kind approved (test override)", () => {
  it("sends the profile change notice with the new value only, once, and marks it sent", async () => {
    const { store, deps, sent } = setup({ approved: { ...ALL_ON, reply_digest: false, reply_posted: false } });
    await store.enqueue(change());
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 1, held: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@example.com", replyTo: supportReplyToOf(), template: "gbp_profile_changed" });
    expect((sent[0] as { data: { text: string } }).data.text).toContain("313-555-0142");
    expect(store.all().find((r) => r.kind === "gbp_change")!.sentAt).toEqual(NOW);
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, held: 1 });
    expect(sent).toHaveLength(1);
  });

  it("sends the digest from counts only, replying to the watched address, and the posted notice from a date only", async () => {
    const { store, deps, sent } = setup({ approved: ALL_ON });
    await store.enqueue(digest());
    await store.enqueue(posted());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 2 });
    expect(sent[0]).toMatchObject({ template: "review_reply_drafts", replyTo: ENV.NORTHLIGHT_REPLY_TO });
    expect((sent[0] as { data: { count: number } }).data.count).toBe(2);
    expect(sent[1]).toMatchObject({ template: "review_reply_posted", replyTo: supportReplyToOf() });
    expect(JSON.stringify(sent)).not.toMatch(/Kowalski|review text/);
  });

  it("retries a failed send on the next run until it goes, and does not send twice", async () => {
    let fail = true;
    const { store, deps, sent } = setup({
      approved: ALL_ON,
      sender: () => ({ kind: "transactional", send: async (m: EmailMessage) => { if (fail) throw new Error("smtp down"); sent.push(m); } }) as unknown as TransactionalEmail,
    });
    await store.enqueue(change());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, failed: 1 });
    expect(store.all()[0]).toMatchObject({ attempts: 1, lastError: "error", sentAt: null, gaveUpAt: null });
    fail = false;
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 1, failed: 0 });
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("keeps a row queued when the owner has no address yet, and logs no address or name", async () => {
    const { store, deps, logs, senderBuilt } = setup({ approved: ALL_ON, ownerAddress: async () => null });
    await store.enqueue(change());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, failed: 1 });
    expect(senderBuilt).not.toHaveBeenCalled();
    expect(logs).toEqual(["[notices] gbp_change not sent for example-roofing (no_owner_address)"]);
  });

  it("holds a digest when NORTHLIGHT_REPLY_TO is unset (no fallback)", async () => {
    const { store, deps, sent } = setup({ approved: ALL_ON, env: {} });
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, failed: 1 });
    expect(sent).toEqual([]);
  });

  it("gives a row up after the attempt cap and says so", async () => {
    const { store, deps } = setup({ approved: ALL_ON, ownerAddress: async () => null });
    const row = await store.enqueue(change());
    for (let i = 0; i < NOTICE_MAX_ATTEMPTS - 1; i++) await store.markFailed(row.id, NOW, "x", false);
    expect(await drainOwnerNotices(deps)).toMatchObject({ failed: 1, gaveUp: 1 });
    expect(store.all()[0]!.gaveUpAt).toEqual(NOW);
    expect(await drainOwnerNotices(deps)).toMatchObject({ failed: 0 });
  });

  it("never emails a sample tenant, and closes its row instead of retrying", async () => {
    const { store, deps, sent, senderBuilt } = setup({ approved: ALL_ON });
    await store.enqueue({ ...change(), tenantSlug: SAMPLE_FIXTURES[0]!.slug });
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, gaveUp: 1 });
    expect(sent).toEqual([]);
    expect(senderBuilt).not.toHaveBeenCalled();
    expect(store.all()[0]!.gaveUpAt).toEqual(NOW);
  });
});

describe("a reply digest is recounted when it is sent", () => {
  const late = () => new Date(NOW.getTime() + 49 * 3600_000);

  it("says how many wait now, not how many there were when it was queued", async () => {
    const { store, deps, sent } = setup({ approved: ALL_ON, waitingDrafts: async () => 5 });
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 1 });
    expect((sent[0] as { data: { count: number } }).data.count).toBe(5);
  });

  it("is closed unsent, and not overdue, when nothing waits", async () => {
    const { store, deps, sent, senderBuilt } = setup({ approved: ALL_ON, waitingDrafts: async () => 0, now: late });
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, failed: 0, gaveUp: 0, overdue: 0 });
    expect(sent).toEqual([]);
    expect(senderBuilt).not.toHaveBeenCalled();
    expect(store.all()[0]).toMatchObject({ lastError: "nothing_waiting", gaveUpAt: late() });
  });

  it("goes once when two are queued for one owner", async () => {
    const { store, deps, sent } = setup({ approved: ALL_ON });
    await store.enqueue(digest("d-1"));
    await store.enqueue(digest("d-2"));
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(store.all().filter((r) => r.lastError === "covered")).toHaveLength(1);
  });

  it("stays queued, never sent with the old count, when the count cannot be read", async () => {
    const { store, deps, sent } = setup({ approved: ALL_ON, waitingDrafts: undefined });
    await store.enqueue(digest());
    expect(await drainOwnerNotices(deps)).toMatchObject({ sent: 0, failed: 1 });
    expect(sent).toEqual([]);
    expect(store.all()[0]).toMatchObject({ lastError: "no_count", sentAt: null, gaveUpAt: null });
  });
});

describe("the outbox", () => {
  it("queues once per tenant, kind and key", async () => {
    const store = memoryOutboxStore();
    const a = await store.enqueue(change("same"));
    const b = await store.enqueue(change("same"));
    expect(b.id).toBe(a.id);
    expect(store.all()).toHaveLength(1);
    expect(a.dueBy.getTime() - a.createdAt.getTime()).toBe(48 * 3600_000);
  });

  it("enqueueNotice never throws: a missing or failing outbox is logged and false", async () => {
    const logs: string[] = [];
    expect(await enqueueNotice(null, change(), (l) => logs.push(l))).toBe(false);
    const broken = { enqueue: async () => { throw new Error("db down owner@example.com"); } } as unknown as OutboxStore;
    expect(await enqueueNotice(broken, change(), (l) => logs.push(l))).toBe(false);
    expect(logs.join("\n")).not.toContain("owner@example.com");
  });
});
