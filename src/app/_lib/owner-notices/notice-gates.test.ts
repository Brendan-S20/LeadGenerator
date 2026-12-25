import { postedKey } from "./posted-key";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ConsentRecordError } from "@/lib/consent";
import type { TransactionalEmail } from "@/lib/providers/types";
import { memoryGbpStore, type GbpStore } from "@/app/_lib/gbp/store";
import { previewProfileSync, syncProfile, type SyncDeps, type UnrecordedWrite } from "@/app/_lib/gbp/sync";
import { connectedManager, SLUG } from "@/app/_lib/gbp/testing";
import { drainOwnerNotices, type DrainDeps } from "./drain";
import { noticeReady } from "./gate";
import { memoryOutboxStore, type NoticeKind, type OutboxStore } from "./outbox";
import { stampNotified } from "./stamp";

/** Issue #64, INV-2: no Google write we cannot tell the owner about, and every sent notice is recorded. */

const NOW = new Date("2026-12-20T15:00:00Z");
const at = (ms: number) => new Date(NOW.getTime() + ms);
const ONLY_POSTED: Record<NoticeKind, boolean> = { gbp_change: false, reply_digest: false, reply_posted: true, reply_unconfirmed: false };
const ALL_ON: Record<NoticeKind, boolean> = { gbp_change: true, reply_digest: true, reply_posted: true, reply_unconfirmed: true };
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };
const keyOf = (reviewId: string) => postedKey(reviewId, NOW);

function drainDeps(store: OutboxStore, over: Partial<DrainDeps> = {}): DrainDeps {
  return {
    store,
    sender: () => ({ send: async () => undefined }) as unknown as TransactionalEmail,
    ownerAddress: async () => "owner@example.com",
    businessName: async () => "Woodward Plumbing",
    accountUrl: () => "https://customerready.example/account",
    now: () => NOW,
    log: () => undefined,
    ...over,
  };
}

async function writable(store: GbpStore = memoryGbpStore()) {
  const { connection, gbp } = await connectedManager({ store, now: NOW });
  const args = { connection, facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] }, confirmed: new Set(["hours"]) };
  const preview = await previewProfileSync(args, { enabled: true, store, gbp });
  if (preview.status !== "preview") throw new Error("expected a plan");
  return { store, gbp, run: (deps: Partial<SyncDeps> = {}) => syncProfile({ ...args, approvedPlanId: preview.planId }, { enabled: true, store, gbp, now: () => NOW, ...deps }) };
}

describe("held notices never crowd out approved ones", () => {
  it("200 older held rows do not keep an approved row out of the batch, and they are still counted", async () => {
    const store = memoryOutboxStore();
    for (let i = 0; i < 200; i++) await store.enqueue({ tenantSlug: SLUG, dedupeKey: `d-${i}`, now: at(-1000), payload: { kind: "reply_digest", count: 1 } });
    await store.enqueue({ tenantSlug: SLUG, dedupeKey: "p", now: NOW, payload: { kind: "reply_posted", postedAt: NOW.toISOString() } });
    expect(await drainOwnerNotices(drainDeps(store, { approved: ONLY_POSTED }))).toMatchObject({ sent: 1, held: 200 });
  });
});

describe("a sent notice stamps action_log.notified_at", () => {
  async function logged(store: GbpStore, action: string, target: string, performedAt: Date) {
    return store.logAction({ tenantSlug: SLUG, consentGrantId: "grant", class: action === "replyToReview" ? "reviews" : "profile_info", action, target, payload: null, performedAt });
  }
  const drainWith = (outbox: OutboxStore, gbp: GbpStore, over: Partial<DrainDeps> = {}) =>
    drainOwnerNotices(drainDeps(outbox, { approved: ALL_ON, stampNotified: (row, when) => stampNotified(gbp, row, when), ...over }));

  it("stamps the change's own action, and the posted reply's action by its review id, and no other row", async () => {
    const gbp = memoryGbpStore();
    const change = await logged(gbp, "gbp.update", "locations/1", NOW);
    const other = await logged(gbp, "gbp.update", "locations/1", NOW);
    const reply = await logged(gbp, "replyToReview", "review-1", NOW);
    const otherReply = await logged(gbp, "replyToReview", "review-2", NOW);
    const outbox = memoryOutboxStore();
    await outbox.enqueue({ tenantSlug: SLUG, dedupeKey: change.id, now: NOW, payload: { kind: "gbp_change", actionId: change.id, changedAt: NOW.toISOString(), changes: [{ field: "phone", label: "Phone number", after: "313-555-0142" }] } });
    await outbox.enqueue({ tenantSlug: SLUG, dedupeKey: keyOf("review-1"), now: NOW, payload: { kind: "reply_posted", postedAt: NOW.toISOString() } });
    expect(await drainWith(outbox, gbp)).toMatchObject({ sent: 2 });
    const stamped = (await gbp.actions(SLUG)).filter((r) => r.notifiedAt).map((r) => r.id);
    expect(stamped.sort()).toEqual([change.id, reply.id].sort());
    expect(stamped).not.toContain(other.id);
    expect(stamped).not.toContain(otherReply.id);
  });

  it("stamps nothing when the send fails, and a failed stamp does not fail the send", async () => {
    const gbp = memoryGbpStore();
    await logged(gbp, "replyToReview", "review-1", NOW);
    const outbox = memoryOutboxStore();
    await outbox.enqueue({ tenantSlug: SLUG, dedupeKey: keyOf("review-1"), now: NOW, payload: { kind: "reply_posted", postedAt: NOW.toISOString() } });
    const down = () => ({ send: async () => { throw new Error("down"); } }) as unknown as TransactionalEmail;
    expect(await drainWith(outbox, gbp, { sender: down })).toMatchObject({ sent: 0, failed: 1 });
    expect((await gbp.actions(SLUG))[0]!.notifiedAt).toBeNull();
    const lines: string[] = [];
    expect(await drainWith(outbox, gbp, { stampNotified: async () => { throw new Error("db"); }, log: (l) => void lines.push(l) })).toMatchObject({ sent: 1, failed: 0 });
    expect(lines.join()).toContain("action_log not stamped");
  });
});

describe("noticeReady", () => {
  const store = () => memoryOutboxStore();
  const yes = () => true;
  const reachable = () => drainDeps(store());
  it("needs the approval and an outbox that answers", async () => {
    expect(await noticeReady("gbp_change", SLUG, store, yes, reachable)).toBe(true);
    expect(await noticeReady("gbp_change", SLUG, store, () => false, reachable)).toBe(false);
    expect(await noticeReady("gbp_change", SLUG, () => null, yes, reachable)).toBe(false);
    expect(await noticeReady("gbp_change", SLUG, () => ({ ...store(), countUnsent: async () => { throw new Error("down"); } }), yes, reachable)).toBe(false);
  });
  it.each([
    ["no sender", { sender: () => null }],
    ["no owner address", { ownerAddress: async () => null }],
    ["no business name", { businessName: async () => null }],
    ["an address lookup that fails", { ownerAddress: async () => Promise.reject(new Error("down")) }],
  ] satisfies [string, Partial<DrainDeps>][])("is not ready with %s", async (_name, gap: Partial<DrainDeps>) => {
    expect(await noticeReady("gbp_change", SLUG, store, yes, () => drainDeps(store(), gap))).toBe(false);
  });
  it("with the shipped constants, no kind is ready", async () => {
    for (const kind of ["gbp_change", "reply_posted"] as const) expect(await noticeReady(kind, SLUG, store)).toBe(false);
  });
});

describe("profile write (issue #64)", () => {
  it.each([["the real gate", {}], ["a gate that says no", { noticeReady: async () => false }]])("refuses before touching Google with %s", async (_n, deps) => {
    const { run, gbp } = await writable();
    const reads = vi.spyOn(gbp, "getLocation");
    expect(await run(deps)).toEqual({ status: "refused", reason: "no_notice" });
    expect(reads).not.toHaveBeenCalled();
    expect(gbp.writes).toHaveLength(0);
  });

  it("a write whose action row is lost still queues the notice and alerts ops with identifiers only, writing once", async () => {
    let lose = false;
    const { run, gbp } = await writable(memoryGbpStore({ failLogAction: () => lose }));
    lose = true;
    const queued: UnrecordedWrite[] = [];
    const alerts: Record<string, string>[] = [];
    await expect(run({ noticeReady: async () => true, queueUnrecorded: async (n) => void queued.push(n), alert: (l) => void alerts.push(l) })).rejects.toBeInstanceOf(ConsentRecordError);
    expect(gbp.writes).toHaveLength(1);
    expect(queued).toEqual([expect.objectContaining({ slug: SLUG, at: NOW, changes: [expect.objectContaining({ field: "hours" })] })]);
    // Random, so nothing derived from Google's value reaches the outbox or the log.
    expect(queued[0]!.key).toMatch(/^unrecorded:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Object.keys(alerts[0]!).sort()).toEqual(["connection", "event", "grant", "tenant"]);
    expect(alerts).toEqual([expect.objectContaining({ event: "gbp.profile_sync.unrecorded_write", tenant: SLUG })]);
    expect(JSON.stringify(alerts)).not.toContain("8:00");
  });
});

describe("only tests may stand in the notice gate", () => {
  it("no production file passes its own noticeReady; the only value passed on is the caller's deps", () => {
    const src = join(process.cwd(), "src");
    const offenders = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.endsWith("gbp/testing.ts") && !f.endsWith("leads/eligibility.ts"))
      .flatMap((f) => readFileSync(join(src, f), "utf8").split("\n").filter((l) => /\bnoticeReady\s*:/.test(l) && !/noticeReady: deps\.noticeReady,/.test(l)).map((l) => `${f}: ${l.trim()}`));
    expect(offenders).toEqual([]);
  });
});
