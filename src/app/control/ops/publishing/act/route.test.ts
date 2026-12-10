import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The publishing write handler at its enforcement point (issue #98, INV-28
 * clause 5 allowlist). Gate tests; they do not get skipped.
 *
 * THE MUTATION PROOF. The first `describe` proves a read-only session
 * reaching Publish or Take offline is refused with the 404 and mutates
 * nothing: the tenant keeps its status, no ledger row and no ops_audit row is
 * written. The real route runs, so the only thing between a read-only session
 * and a write is `requireWriteOperator` as the route's first statement. To
 * prove it bites, change it to `requireOperator` in `route.ts` and feed the
 * write path a forged session: the read-only session then reaches the store
 * and these go red. It is reverted.
 *
 * Files mode throughout, every store rooted in a temp directory.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET, POST } from "./route";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "@/app/_lib/ops/accounts-db";
import { applyPublishWrite, defaultPublishWriteDeps, PUBLISH_AUDIT, type PublishWriteDeps } from "@/app/_lib/ops/publish-write";
import { emptySubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, builtServed, ownerSuppliedProof, stubSource, vandenbergFacts } from "@/app/_lib/publish/testing";
import { installMemoryTakedownRequestsForTests, memoryTakedownRequests } from "@/app/_lib/takedown/memory";
import { filesIndexingStore, type IndexingTable } from "@/app/_lib/indexing/store";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import type { ProofFeed } from "@/lib/schemas/site";

const SLUG = "alpha-roofing";
const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const saved = {
  OPS_TOKEN: process.env.OPS_TOKEN,
  OPS_SESSION_SIGNING_SECRET: process.env.OPS_SESSION_SIGNING_SECRET,
  NORTHLIGHT_PUBLISH_DIR: process.env.NORTHLIGHT_PUBLISH_DIR,
  NORTHLIGHT_SUBSCRIPTIONS_DIR: process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR,
  NORTHLIGHT_PROSPECTS_DIR: process.env.NORTHLIGHT_PROSPECTS_DIR,
  NORTHLIGHT_SITES_DIR: process.env.NORTHLIGHT_SITES_DIR,
  NORTHLIGHT_INDEXING_DIR: process.env.NORTHLIGHT_INDEXING_DIR,
};

let dir: string;
let store: PublishStore;
let indexing: IndexingTable;
let auditRows: OpsAuditEntry[];
let writeCookie: string;
let operatorId: string;
let clean: ProspectRecord;
let cleanServed: ServedSite;

beforeAll(async () => {
  clean = { slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed };
  cleanServed = await builtServed(SLUG, clean);
}, 60_000);

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/publishing/act", { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

const readCookieValue = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
const csrfFor = (cookie: string) => opsCsrfToken(cookie) as string;
const location = (res: Response) => new URL(res.headers.get("location") ?? "http://x/").pathname + new URL(res.headers.get("location") ?? "http://x/").search;
const subscriptionBytes = () => readFileSync(join(dir, "subscriptions", `${SLUG}.json`), "utf8");

async function goLive(): Promise<void> {
  await store.setState(SLUG, { status: "publishing" });
  await store.setState(SLUG, { status: "live", publishedAt: "2026-10-28T12:00:00.000Z" });
  await store.logEvent(SLUG, { action: "publish", result: "outreach", actor: "operator:earlier", siteRef: "v1", rules: [], at: new Date("2026-10-28T12:00:00.000Z") });
}

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-pubwrite-"));
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_INDEXING_DIR = join(dir, "indexing");
  store = filesPublishStore({ publishRoot: join(dir, "publish") });
  indexing = filesIndexingStore({ indexingRoot: join(dir, "indexing") });
  installMemoryTakedownRequestsForTests(null);

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  const session = await base.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } });
});

afterEach(() => {
  installOpsAccounts(null);
  installMemoryTakedownRequestsForTests(null);
  shared.cookie = undefined;
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  process.env.DATA_BACKEND = "files";
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("MUTATION PROOF: a read-only session cannot publish or take a site offline", () => {
  it("refuses publish from a read-only session with the 404 and writes nothing", async () => {
    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    await expect(POST(actReq(readCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(readCookie) }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
    expect(await store.latestEvent(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses take offline from a read-only session and the site stays live", async () => {
    await goLive();
    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    await expect(
      POST(actReq(readCookie, { action: "take_offline", cause: "operator_hold", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(readCookie) })),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect((await store.state(SLUG)).status).toBe("live");
    expect(auditRows).toEqual([]);
  });

  it("refuses with no session at all, and GET is the 404 for a write operator too", async () => {
    await expect(POST(actReq(undefined, { action: "publish", slug: SLUG, typedSlug: SLUG }))).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = writeCookie;
    expect((await GET()).status).toBe(404);
  });
});

describe("CSRF and the typed-slug confirm", () => {
  beforeEach(() => {
    shared.cookie = writeCookie;
  });

  it("a cross-origin post, a missing token and a wrong token are the 404, and change nothing", async () => {
    const fields = { action: "publish", slug: SLUG, typedSlug: SLUG };
    expect((await POST(actReq(writeCookie, { ...fields, csrf: csrfFor(writeCookie) }, "https://evil.example"))).status).toBe(404);
    expect((await POST(actReq(writeCookie, fields))).status).toBe(404);
    expect((await POST(actReq(writeCookie, { ...fields, csrf: csrfFor(readCookieValue()) }))).status).toBe(404);
    expect(await store.latestEvent(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("a typed slug that does not match writes nothing and says so", async () => {
    await goLive();
    for (const action of ["publish", "take_offline"]) {
      const res = await POST(actReq(writeCookie, { action, cause: "operator_hold", slug: SLUG, typedSlug: "alpha-roofin", csrf: csrfFor(writeCookie) }));
      expect(res.status).toBe(303);
      expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=confirm_mismatch`);
    }
    expect((await store.state(SLUG)).status).toBe("live");
    expect(auditRows).toEqual([]);
  });

  it("an unknown action or cause is the 404", async () => {
    expect((await POST(actReq(writeCookie, { action: "delete", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }))).status).toBe(404);
    expect((await POST(actReq(writeCookie, { action: "take_offline", cause: "canceled", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }))).status).toBe(404);
  });
});

describe("Publish", () => {
  beforeEach(() => {
    shared.cookie = writeCookie;
  });

  it("is refused while the launch hold is on (live: false injected), with one refused row and one audit row", async () => {
    // PUBLISH_LIVE is true in this commit; inject live: false so the hold path
    // stays covered. The real-flag-true path is the next test (hold lifted).
    const deps: PublishWriteDeps = {
      ...defaultPublishWriteDeps,
      outreach: (slug, actor) =>
        publishOutreach(slug, actor, {
          live: false,
          store,
          source: stubSource({ record: clean, served: cleanServed }),
          subscription: async (s) => emptySubscription(s),
        }),
    };
    const res = await applyPublishWrite(actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }), gateFor(), deps);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=refused_launch_hold`);
    expect(await store.state(SLUG)).toEqual({ status: "preview", publishedAt: null });
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "refused", result: "launch_hold", actor: `operator:${operatorId}` });
    expect(auditRows).toEqual([
      expect.objectContaining({ operatorId, action: PUBLISH_AUDIT.publish, target: SLUG, detail: expect.objectContaining({ path: "outreach", outcome: "refused", reason: "launch_hold" }) }),
    ]);
  });

  it("with the hold lifted in the deps, publishes an unclaimed site as outreach, actor operator:<id>", async () => {
    const source = stubSource({ record: clean, served: cleanServed });
    const deps: PublishWriteDeps = {
      ...defaultPublishWriteDeps,
      outreach: (slug, actor) => publishOutreach(slug, actor, { live: true, store, source, subscription: async (s) => emptySubscription(s) }),
    };
    const res = await applyPublishWrite(actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }), gateFor(), deps);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=published_outreach`);
    expect((await store.state(SLUG)).status).toBe("live");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "publish", result: "outreach", actor: `operator:${operatorId}`, siteRef: "v1" });
    expect(auditRows[0]).toMatchObject({ action: PUBLISH_AUDIT.publish, detail: { path: "outreach", outcome: "live", ref: "v1" } });
  });

  it("issue #41: after a publish the live check runs once; a non-200 rides as ?live= and is audited, and the publish stands", async () => {
    const source = stubSource({ record: clean, served: cleanServed });
    const seen: string[] = [];
    const deps: PublishWriteDeps = {
      ...defaultPublishWriteDeps,
      outreach: (slug, actor) => publishOutreach(slug, actor, { live: true, store, source, subscription: async (s) => emptySubscription(s) }),
      liveCheck: async (slug) => (seen.push(slug), "gated"),
    };
    const res = await applyPublishWrite(actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }), gateFor(), deps);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=published_outreach&live=gated`);
    expect(seen).toEqual([SLUG]);
    expect((await store.state(SLUG)).status).toBe("live");
    expect(auditRows[0]).toMatchObject({ detail: { outcome: "live", liveCheck: "gated" } });
  });

  it("issue #41: a 200 adds nothing to the redirect; a refusal never runs the check", async () => {
    const source = stubSource({ record: clean, served: cleanServed });
    let calls = 0;
    const base: PublishWriteDeps = { ...defaultPublishWriteDeps, liveCheck: async () => (calls++, "ok") };
    const refused = await applyPublishWrite(
      actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }),
      gateFor(),
      { ...base, outreach: (slug, actor) => publishOutreach(slug, actor, { live: false, store, source, subscription: async (s) => emptySubscription(s) }) },
    );
    expect(location(refused)).toBe(`/ops/prospects/${SLUG}?pub=refused_launch_hold`);
    expect(calls).toBe(0);
    const ok = await applyPublishWrite(
      actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }),
      gateFor(),
      { ...base, outreach: (slug, actor) => publishOutreach(slug, actor, { live: true, store, source, subscription: async (s) => emptySubscription(s) }) },
    );
    expect(location(ok)).toBe(`/ops/prospects/${SLUG}?pub=published_outreach`);
    expect(calls).toBe(1);
  });

  it("an owner-claimed tenant cannot be outreach-published over a stale owner review: it takes the owner path and is refused", async () => {
    await overwriteSubscription(activePlan(SLUG));
    const owned = { ...clean, proof: ownerSuppliedProof() };
    const ownedServed = await builtServed(SLUG, owned);
    expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { store, source: stubSource({ record: owned, served: ownedServed }) })).toBe("recorded");
    // A regenerate since: the served version and bytes moved on from the review.
    const source = stubSource({ record: clean, served: { ...cleanServed, ref: "v2" } });
    const outreachCalls: string[] = [];
    const deps: PublishWriteDeps = {
      ...defaultPublishWriteDeps,
      outreach: async (slug, actor) => {
        outreachCalls.push(slug);
        return await publishOutreach(slug, actor, { live: true, store, source });
      },
      owner: (slug, actor) =>
        publishSite(slug, actor, { live: true, store, source, subscription: async (s) => activePlan(s), factsGate: async () => ({ kind: "off" }), hasPhone: async () => true, pause: async () => null }),
      ownerPhone: async () => true,
    };
    const res = await applyPublishWrite(actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }), gateFor(), deps);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=refused_review_stale`);
    expect(outreachCalls).toEqual([]);
    expect((await store.state(SLUG)).status).toBe("preview");
    expect(auditRows[0]).toMatchObject({ detail: { path: "owner", outcome: "refused", reason: "review_stale" } });
  });

  it("the owner path refuses a site with no dialable phone before publishSite runs (#54)", async () => {
    await overwriteSubscription(activePlan(SLUG));
    const ownerCalls: string[] = [];
    const deps: PublishWriteDeps = { ...defaultPublishWriteDeps, ownerPhone: async () => false, owner: async (slug) => (ownerCalls.push(slug), { ok: false, reason: "launch_hold", rules: [] }) };
    const res = await applyPublishWrite(actReq(writeCookie, { action: "publish", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }), gateFor(), deps);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=refused_no_phone`);
    expect(ownerCalls).toEqual([]);
  });
});

describe("Take offline", () => {
  beforeEach(() => {
    shared.cookie = writeCookie;
  });

  it("takes a live site to paused, revokes its index approval (issue #41), and leaves the subscription record byte for byte untouched", async () => {
    await overwriteSubscription(activePlan(SLUG));
    const before = subscriptionBytes();
    await goLive();
    await indexing.approve(SLUG, { actor: "operator:brendan", paths: ["/"], at: new Date("2026-10-28T12:30:00.000Z") });
    const res = await POST(actReq(writeCookie, { action: "take_offline", cause: "operator_hold", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }));
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=offline_operator_hold`);
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ result: "operator_hold", actor: `operator:${operatorId}` });
    expect(await indexing.state(SLUG)).toEqual({ approvedAt: null, approvedBy: null });
    expect((await indexing.events(SLUG)).at(-1)).toMatchObject({ action: "revoke", actor: `operator:${operatorId}`, reason: "operator_hold" });
    expect(subscriptionBytes()).toBe(before);
    expect(auditRows).toEqual([
      expect.objectContaining({
        action: PUBLISH_AUDIT.takeOffline,
        target: SLUG,
        detail: { slug: SLUG, cause: "operator_hold", outcome: "unpublished", requestsClosed: 0, indexRevoked: "revoked" },
      }),
    ]);
  });

  it("at the business's request, closes the slug's open take-down requests and no other slug's", async () => {
    const queue = memoryTakedownRequests();
    const at = new Date("2026-10-28T13:00:00.000Z");
    await queue.insert(SLUG, { requesterName: "Pat Alpha", requesterEmail: "pat@alpha.example", relationship: "owner", message: null, at });
    await queue.insert("beta-roofing", { requesterName: "Sam Beta", requesterEmail: "sam@beta.example", relationship: "staff", message: "please", at });
    await goLive();
    const res = await POST(actReq(writeCookie, { action: "take_offline", cause: "owner_takedown_request", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }));
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=offline_owner_takedown_request`);
    const rows = await queue.listForOps();
    expect(rows.find((r) => r.slug === SLUG)).toMatchObject({ resolution: "taken_offline", resolvedBy: `operator:${operatorId}` });
    expect(rows.find((r) => r.slug === "beta-roofing")).toMatchObject({ resolvedAt: null });
    expect(auditRows[0]).toMatchObject({ detail: { cause: "owner_takedown_request", requestsClosed: 1 } });
  });

  it("issue #251: on a site a billing pause already took down, a take-down records its reason and closes the requests", async () => {
    const queue = memoryTakedownRequests();
    await queue.insert(SLUG, { requesterName: "Pat Alpha", requesterEmail: "pat@alpha.example.invalid", relationship: "owner", message: null, at: new Date("2026-10-28T13:00:00.000Z") });
    await goLive();
    await unpublishTenant(SLUG, "paused", "billing", { store, indexing });
    const res = await POST(actReq(writeCookie, { action: "take_offline", cause: "owner_takedown_request", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }));
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=recorded_owner_takedown_request`);
    expect((await store.state(SLUG)).status).toBe("paused");
    expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ result: "owner_takedown_request", actor: `operator:${operatorId}` });
    expect((await queue.listForOps()).find((r) => r.slug === SLUG)).toMatchObject({ resolution: "taken_offline" });
    expect(auditRows[0]).toMatchObject({ detail: { cause: "owner_takedown_request", outcome: "recorded", requestsClosed: 1 } });
  });

  it("issue #251: a hold on a paused site records its reason", async () => {
    await goLive();
    await unpublishTenant(SLUG, "paused", "billing", { store, indexing });
    const res = await POST(actReq(writeCookie, { action: "take_offline", cause: "operator_hold", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }));
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=recorded_operator_hold`);
    expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ result: "operator_hold" });
  });

  it("a site that is not live changes nothing and records nothing", async () => {
    const res = await POST(actReq(writeCookie, { action: "take_offline", cause: "operator_hold", slug: SLUG, typedSlug: SLUG, csrf: csrfFor(writeCookie) }));
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=not_live`);
    expect(await store.latestEvent(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });
});

function gateFor(): ResolvedOpsSession {
  return { operator: { id: operatorId }, session: {} } as unknown as ResolvedOpsSession;
}
