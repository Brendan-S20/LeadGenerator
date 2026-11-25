import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { publishSite, unpublishTenant, type PublishOutcome } from "@/app/_lib/publish/publish";
import { emptySubscription, loadSubscription, overwriteSubscription, type StoreRoot } from "./store";
import { handleBillingEvent, type BillingPublishDeps } from "./webhook";

/**
 * Issue #251, ADR-0034 decision 9: a pause started in Stripe takes the site
 * off its public address the way the operator pause does, and a resume
 * brings it back through the one publish step. Files mode, a temp dir, no
 * provider, no database.
 */

const SLUG = "acme-hvac";
const SESSION = "cs_live_1";
let dir: string;
let root: StoreRoot;
let store: PublishStore;
let unpublishCalls: string[];
let republishCalls: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-webhook-pause-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
  store = filesPublishStore({ publishRoot: join(dir, "publish") });
  unpublishCalls = [];
  republishCalls = [];
  openRequests = 0;
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", live: true, tier: "growth", activeSessionId: SESSION }, root);
  await store.setState(SLUG, { status: "live", publishedAt: "2026-10-17T21:00:00.000Z" });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The real unpublish, against the temp store. */
const unpublish: typeof unpublishTenant = (slug, cause, actor) => {
  unpublishCalls.push(`${slug}:${cause}:${actor}`);
  return unpublishTenant(slug, cause, actor, { store });
};

/**
 * Stands in for the publish step's write once every check passed: live with a
 * new `published_at` and a `publish` row, as `publishSite` writes. The checks
 * themselves are `publishSite`'s own tests; the refusals below run it for real.
 */
const republishOk = async (slug: string, actor: string): Promise<PublishOutcome> => {
  republishCalls.push(`${slug}:${actor}`);
  const publishedAt = "2026-11-02T12:00:00.000Z";
  await store.setState(slug, { status: "publishing" });
  await store.setState(slug, { status: "live", publishedAt });
  await store.logEvent(slug, { action: "publish", result: "live", actor, siteRef: "v1", rules: [], at: new Date(publishedAt) });
  return { ok: true, publishedAt, ref: "v1" };
};

let openRequests: number;
const deps = (over: Partial<BillingPublishDeps> = {}): BillingPublishDeps => ({ unpublish, republish: republishOk, store, openTakedowns: async () => openRequests, ...over });

let evtSeq = 0;
const updated = (paused: boolean | undefined, at: string, extra: Record<string, unknown> = {}): BillingEvent =>
  ({
    type: "subscription.updated",
    sessionId: SESSION,
    tenantSlug: SLUG,
    tier: "growth",
    occurredAt: new Date(at),
    test: false,
    providerEventId: `evt_pause${++evtSeq}`,
    ...(paused === undefined ? {} : { paused }),
    ...extra,
  }) as BillingEvent;

describe("issue #251: a Stripe-side pause takes the site off its public address", () => {
  it("pause_collection set: a live site moves to paused, recorded as billing with cause paused", async () => {
    const result = await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    expect(result.applied).toBe(true);
    expect(result.record.state).toBe("active");
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "unpublish", result: "paused", actor: "billing" });
    expect(republishCalls).toEqual([]);
  });

  it("nothing about billing changes: the record keeps its state, tier and receipts", async () => {
    const before = await loadSubscription(SLUG, root);
    const { record } = await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    expect(record.state).toBe(before.state);
    expect(record.tier).toBe(before.tier);
    expect(record.receipts).toEqual(before.receipts);
    expect(record.canceledAt).toBe(before.canceledAt);
  });

  it("a replay of the same pause event is a no-op: no second unpublish", async () => {
    const pause = updated(true, "2026-11-01T12:00:00.000Z");
    await handleBillingEvent(pause, root, deps());
    const again = await handleBillingEvent(pause, root, deps());
    expect(again.applied).toBe(false);
    expect(unpublishCalls).toHaveLength(1);
  });

  it("a second, distinct pause update (or Stripe's echo of an operator pause) writes nothing more", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const rowsBefore = await store.latestEvent(SLUG);
    await handleBillingEvent(updated(true, "2026-11-01T12:05:00.000Z"), root, deps());
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toEqual(rowsBefore);
  });

  it("an update that does not say (the fake, or an object without the field) moves no site", async () => {
    await handleBillingEvent(updated(undefined, "2026-11-01T12:00:00.000Z"), root, deps());
    expect((await store.state(SLUG)).status).toBe("live");
    expect(unpublishCalls).toEqual([]);
    expect(republishCalls).toEqual([]);
  });

  it("a failed unpublish never fails the billing event", async () => {
    const result = await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps({ unpublish: async () => "failed" }));
    expect(result.applied).toBe(true);
  });
});

describe("issue #251: a resume brings the site back through the publish step", () => {
  it("pause_collection cleared: the paused site goes back up through the publish step, as billing", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([`${SLUG}:billing`]);
    expect(await store.state(SLUG)).toEqual({ status: "live", publishedAt: "2026-11-02T12:00:00.000Z" });
  });

  it("after an operator pause (cause paused, actor ops), Stripe's resume brings it back the same way", async () => {
    await unpublishTenant(SLUG, "paused", "ops:op_1", { store });
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([`${SLUG}:billing`]);
    expect((await store.state(SLUG)).status).toBe("live");
  });

  it("a replayed resume, and a second distinct resume update, publish nothing twice", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const resume = updated(false, "2026-11-02T12:00:00.000Z");
    await handleBillingEvent(resume, root, deps());
    const replay = await handleBillingEvent(resume, root, deps());
    expect(replay.applied).toBe(false);
    await handleBillingEvent(updated(false, "2026-11-03T12:00:00.000Z"), root, deps());
    expect(republishCalls).toHaveLength(1);
  });

  it("an update with collection running on a site that is live, or was never published, publishes nothing", async () => {
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([]);
    const other = "never-published-co";
    await overwriteSubscription({ ...emptySubscription(other), state: "active", live: true, tier: "growth", activeSessionId: "cs_live_2" }, root);
    await handleBillingEvent({ ...updated(false, "2026-11-02T12:00:00.000Z"), tenantSlug: other, sessionId: "cs_live_2" } as BillingEvent, root, deps());
    expect(republishCalls).toEqual([]);
    expect((await store.state(other)).status).toBe("preview");
  });

  it("a site ops took offline (operator_hold or a take-down request) stays down on resume", async () => {
    for (const cause of ["operator_hold", "owner_takedown_request"] as const) {
      await store.setState(SLUG, { status: "live", publishedAt: "2026-10-17T21:00:00.000Z" });
      await unpublishTenant(SLUG, cause, "operator:op_1", { store });
      await handleBillingEvent(updated(false, `2026-11-0${cause === "operator_hold" ? 2 : 3}T12:00:00.000Z`), root, deps());
      expect((await store.state(SLUG)).status).toBe("paused");
    }
    expect(republishCalls).toEqual([]);
  });

  it("Stripe delivers out of order: a late pause older than the resume already applied moves nothing", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    await handleBillingEvent(updated(false, "2026-11-03T12:00:00.000Z"), root, deps());
    expect((await store.state(SLUG)).status).toBe("live");
    // An older pause event arrives late (a retry of a delivery that failed earlier).
    await handleBillingEvent(updated(true, "2026-11-02T12:00:00.000Z"), root, deps());
    expect((await store.state(SLUG)).status).toBe("live");
    expect(unpublishCalls).toHaveLength(1);
  });

  it("a canceled plan's update moves no site", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    await handleBillingEvent({ ...updated(undefined, "2026-11-01T13:00:00.000Z"), type: "subscription.canceled" } as BillingEvent, root, { ...deps(), disconnectGbp: async () => undefined as never });
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([]);
  });
});

describe("issue #251: a resume the publish step refuses leaves the site down and shows ops why", () => {
  // The real publish step, with its reads stubbed: each refusal writes its
  // `refused` row with the code, which the business record's Publishing row shows.
  const real = (over: Parameters<typeof publishSite>[2] = {}) => (slug: string, actor: string) =>
    publishSite(slug, actor, { store, live: true, subscription: (s) => loadSubscription(s, root), pause: async () => null, ...over });

  it("the launch hold refuses: still paused, a refused row with launch_hold, actor billing", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps({ republish: real({ live: false }) }));
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "launch_hold", actor: "billing" });
  });

  it("a pause the provider still holds refuses as plan_paused", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const stillPaused = real({ pause: async () => ({ resumesAt: null }) as never });
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps({ republish: stillPaused }));
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "plan_paused", actor: "billing" });
  });

  it("a review that no longer matches (content changed while paused) refuses, and the site stays down", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const stale: typeof republishOk = async (slug, actor) => {
      republishCalls.push(`${slug}:${actor}`);
      await store.logEvent(slug, { action: "refused", result: "review_stale", actor, siteRef: null, rules: [], at: new Date("2026-11-02T12:00:00.000Z") });
      return { ok: false, reason: "review_stale", rules: [] };
    };
    const result = await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps({ republish: stale }));
    expect(result.applied).toBe(true);
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "review_stale" });
    // A later update retries through the same step, never around it.
    await handleBillingEvent(updated(false, "2026-11-03T12:00:00.000Z"), root, deps({ republish: stale }));
    expect(republishCalls).toHaveLength(2);
  });

  it("a publish record that cannot be read puts nothing up and never fails the event", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const broken: PublishStore = { ...store, state: async () => Promise.reject(new Error("db away")) };
    const result = await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps({ store: broken }));
    expect(result.applied).toBe(true);
    expect(republishCalls).toEqual([]);
  });
});

describe("issue #251: a take-down or hold during a pause is never undone by a resume", () => {
  it("ops' Take offline on the paused site (take-down) is recorded, and the resume leaves it down", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    expect(await unpublishTenant(SLUG, "owner_takedown_request", "operator:op_1", { store })).toBe("recorded");
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([]);
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ result: "owner_takedown_request" });
  });

  it("ops' hold on the paused site is recorded, and the resume leaves it down", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    expect(await unpublishTenant(SLUG, "operator_hold", "operator:op_1", { store })).toBe("recorded");
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([]);
    expect((await store.state(SLUG)).status).toBe("paused");
  });

  it("a take-down request still open (ops has not acted) holds the resume, with a refused row ops can see", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    openRequests = 1;
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([]);
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "takedown_requested", actor: "billing" });
    // Once the request is closed without a take-down (and no hold recorded), a later update brings it back.
    openRequests = 0;
    await handleBillingEvent(updated(false, "2026-11-03T12:00:00.000Z"), root, deps());
    expect(republishCalls).toEqual([`${SLUG}:billing`]);
  });

  it("the default reader counts the slug's open requests in the take-down queue, not another slug's or a closed one", async () => {
    const { installMemoryTakedownRequestsForTests, memoryTakedownRequests } = await import("@/app/_lib/takedown/memory");
    installMemoryTakedownRequestsForTests(null);
    const queue = memoryTakedownRequests();
    await queue.insert("other-slug", { requesterName: "Sam Other", requesterEmail: "sam@other.example.invalid", relationship: "owner", message: null, at: new Date("2026-11-01T13:00:00.000Z") });
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    const { openTakedowns: _drop, ...withDefault } = deps();
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, withDefault);
    expect(republishCalls).toEqual([`${SLUG}:billing`]);

    await unpublishTenant(SLUG, "paused", "billing", { store });
    await queue.insert(SLUG, { requesterName: "Pat Acme", requesterEmail: "pat@acme.example.invalid", relationship: "owner", message: null, at: new Date("2026-11-03T13:00:00.000Z") });
    await handleBillingEvent(updated(false, "2026-11-04T12:00:00.000Z"), root, withDefault);
    expect(republishCalls).toHaveLength(1);
    installMemoryTakedownRequestsForTests(null);
  });

  it("a take-down queue that cannot be read puts nothing up", async () => {
    await handleBillingEvent(updated(true, "2026-11-01T12:00:00.000Z"), root, deps());
    await handleBillingEvent(updated(false, "2026-11-02T12:00:00.000Z"), root, deps({ openTakedowns: async () => Promise.reject(new Error("db away")) }));
    expect(republishCalls).toEqual([]);
    expect((await store.state(SLUG)).status).toBe("paused");
  });
});
