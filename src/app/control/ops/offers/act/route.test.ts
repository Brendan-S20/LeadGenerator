import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The offer takedown write handler at its enforcement point (issue #211, Terms
 * §5, INV-28 clause 5 allowlist). Gate tests; they do not get skipped.
 *
 * THE MUTATION PROOF. A read-only OPS_TOKEN session reaching the verb is
 * refused with the 404 and mutates nothing: the offer stays, no ops_audit row.
 * The real route runs, so the only thing between a read-only session and the
 * delete is `requireWriteOperator` as the route's first statement.
 *
 * Files mode: the offer store is the in-process memory store.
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
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { installMemorySiteOffersForTests, memorySiteOffers } from "@/app/_lib/site-offers/memory";
import { activeOfferFor, type OfferServeDeps } from "@/app/_lib/site-offers/banner";
import { offerTakedownNotice, OFFER_TAKEDOWN_AUDIT, OFFER_TAKEDOWN_FAILED_AUDIT, type TakedownLedger } from "@/app/_lib/site-offers/takedown";
import type { SiteOffersTable } from "@/lib/providers/db";
import { BusinessFacts } from "@/lib/schemas/site";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const SLUG = "vandenberg-heating";
const OTHER = "alpha-heating";
const saved = { token: process.env.OPS_TOKEN, secret: process.env.OPS_SESSION_SIGNING_SECRET };

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-0000000000aa",
  legalName: "Test Heating LLC",
  displayName: "Test Heating",
  phone: "(313) 555-0100",
  city: "Dearborn",
  region: "MI",
  services: [{ name: "Furnace tune-up" }],
});

let auditRows: Array<OpsAuditEntry & { at: string }>;
let writeCookie: string;
let operatorId: string;

/** The owner's read of the rows this test wrote, as `postgresLifecycleLedger` returns them: no operator id. */
const ledger: TakedownLedger = {
  list: async ({ actions, target, since }) =>
    auditRows
      .filter((r) => actions.includes(r.action) && (target === undefined || r.target === target) && Date.parse(r.at) >= since.getTime())
      .map((r) => ({ action: r.action, target: r.target ?? null, detail: (r.detail ?? null) as Record<string, unknown> | null, at: r.at })),
};

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/offers/act", { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

async function post(fields: Record<string, string>, cookie = writeCookie, origin?: string): Promise<Response> {
  shared.cookie = cookie;
  return POST(actReq(cookie, fields, origin));
}

const readCookie = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;

async function putOffer(slug: string, offerText = "$50 off a furnace tune-up", at = new Date("2026-11-20T15:00:00.000Z")) {
  return memorySiteOffers().put(slug, { offerText, price: "$50 off", terms: null, startsOn: "2026-11-20", endsOn: "2026-12-31", setBy: "acct_owner", at });
}

async function fields(over: Record<string, string> = {}, cookie = writeCookie): Promise<Record<string, string>> {
  const offer = await memorySiteOffers().get(SLUG);
  return {
    action: "takedown",
    slug: SLUG,
    csrf: opsCsrfToken(cookie) as string,
    offerUpdatedAt: offer?.updatedAt ?? "",
    typedSlug: SLUG,
    reason: "claim",
    note: "Regular price not on their own site.",
    ...over,
  };
}

const location = (res: Response) => new URL(res.headers.get("location") ?? "").pathname + new URL(res.headers.get("location") ?? "").search;

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  installMemorySiteOffersForTests(null);
  await putOffer(SLUG);
  await putOffer(OTHER, "$25 off a duct cleaning");
  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  installOpsAccounts({
    ...base,
    appendAudit: async (e) => {
      auditRows.push({ ...e, at: new Date().toISOString() });
      await base.appendAudit(e);
    },
  });
});

afterEach(() => {
  installOpsAccounts(null);
  installMemorySiteOffersForTests(null);
  shared.cookie = undefined;
  if (saved.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved.token;
  if (saved.secret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved.secret;
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("MUTATION PROOF: a read-only session cannot take an offer down", () => {
  it("refuses an OPS_TOKEN read-only session with the 404 and mutates nothing", async () => {
    const cookie = readCookie();
    await expect(post(await fields({}, cookie), cookie)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await memorySiteOffers().get(SLUG)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses with no session at all, and GET is the same 404", async () => {
    shared.cookie = undefined;
    await expect(POST(actReq(undefined, { action: "takedown", slug: SLUG }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(GET()).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = writeCookie;
    expect((await GET()).status).toBe(404);
  });
});

describe("CSRF, the typed confirm and the reason", () => {
  it("refuses a missing or wrong CSRF token, and a cross-origin post, with the 404", async () => {
    expect((await post(await fields({ csrf: "" }))).status).toBe(404);
    expect((await post(await fields({ csrf: "x".repeat(43) }))).status).toBe(404);
    expect((await post(await fields(), writeCookie, "https://evil.example")).status).toBe(404);
    expect(await memorySiteOffers().get(SLUG)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses an unknown verb or a malformed slug with the 404", async () => {
    expect((await post(await fields({ action: "remove" }))).status).toBe(404);
    expect((await post(await fields({ slug: "../x", typedSlug: "../x" }))).status).toBe(404);
    expect(auditRows).toEqual([]);
  });

  it("takes nothing down on a typed-slug mismatch, a missing reason, or Other with no note", async () => {
    let res = await post(await fields({ typedSlug: OTHER }));
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=confirm_mismatch&slug=${SLUG}`);
    res = await post(await fields({ reason: "" }));
    expect(location(res)).toContain("takedown=need_reason");
    res = await post(await fields({ reason: "other", note: "  " }));
    expect(location(res)).toContain("takedown=need_note");
    res = await post(await fields({ note: "two\nlines" }));
    expect(location(res)).toContain("takedown=need_note");
    expect(await memorySiteOffers().get(SLUG)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("takes nothing down when the owner saved a different offer since the page loaded", async () => {
    const stale = await fields();
    await putOffer(SLUG, "Fixed: $50 off a tune-up", new Date("2026-11-21T15:00:00.000Z"));
    const res = await post(stale);
    expect(location(res)).toContain("takedown=changed");
    expect((await memorySiteOffers().get(SLUG))?.offerText).toBe("Fixed: $50 off a tune-up");
    expect(auditRows).toEqual([]);
  });

  it("reports none, and logs nothing, when the business has no offer", async () => {
    await memorySiteOffers().remove(SLUG);
    const res = await post(await fields({ offerUpdatedAt: "2026-11-20T15:00:00.000Z" }));
    expect(location(res)).toContain("takedown=none");
    expect(auditRows).toEqual([]);
  });
});

describe("the takedown", () => {
  it("removes this tenant's offer only, and the site stops showing it on the next render", async () => {
    const now = new Date("2026-11-25T17:00:00.000Z");
    const deps: OfferServeDeps = {
      store: () => memorySiteOffers(),
      subscription: async () => ({ state: "active", tier: "growth" }),
      record: async () => ({ facts: FACTS }),
    };
    expect(await activeOfferFor(SLUG, now, deps)).not.toBeNull();
    const res = await post(await fields());
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=done&slug=${SLUG}`);
    expect(await memorySiteOffers().get(SLUG)).toBeNull();
    expect(await activeOfferFor(SLUG, now, deps)).toBeNull();
    // Tenant scoping: the other business's offer is untouched and still serves.
    expect((await memorySiteOffers().get(OTHER))?.offerText).toBe("$25 off a duct cleaning");
    expect(await activeOfferFor(OTHER, now, deps)).not.toBeNull();
  });

  it("writes one ops_audit row: who, when, which offer, and the reason", async () => {
    const before = await memorySiteOffers().get(SLUG);
    const t0 = Date.now();
    await post(await fields());
    expect(auditRows).toHaveLength(1);
    const row = auditRows[0]!;
    expect(row.operatorId).toBe(operatorId);
    expect(row.action).toBe(OFFER_TAKEDOWN_AUDIT);
    expect(row.target).toBe(SLUG);
    expect(Date.parse(row.at)).toBeGreaterThanOrEqual(t0);
    expect(row.detail).toEqual({
      slug: SLUG,
      offer: {
        offerText: "$50 off a furnace tune-up",
        price: "$50 off",
        terms: null,
        startsOn: "2026-11-20",
        endsOn: "2026-12-31",
        offerUpdatedAt: before!.updatedAt,
      },
      reason: "claim",
      note: "Regular price not on their own site.",
      removed: true,
    });
  });

  it("still reports the outcome, flagged audit=failed, when the ops_audit write fails", async () => {
    // A working session store whose audit append throws.
    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Lee Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    installOpsAccounts({ ...base, appendAudit: async () => Promise.reject(new Error("down")) });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await post(await fields({}, cookie), cookie);
    error.mockRestore();
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=done&slug=${SLUG}&audit=failed`);
    expect(await memorySiteOffers().get(SLUG)).toBeNull();
  });

  it("shows the owner the takedown on screen, and clears it once they post a corrected offer", async () => {
    await post(await fields());
    const owner = await offerTakedownNotice(SLUG, { ledger, store: memorySiteOffers() });
    expect(owner).toEqual({ kind: "down", at: auditRows[0]!.at, reason: "claim", offerText: "$50 off a furnace tune-up" });
    // The other tenant sees nothing.
    expect(await offerTakedownNotice(OTHER, { ledger, store: memorySiteOffers() })).toBeNull();
    // The owner posts a corrected offer: the note turns into the corrected line.
    await putOffer(SLUG, "$50 off a tune-up, regular $189", new Date(Date.now() + 1000));
    expect((await offerTakedownNotice(SLUG, { ledger, store: memorySiteOffers() }))?.kind).toBe("corrected");
  });
});

/**
 * Sentry's review of #313 (B1): a delete that throws must never leave /account
 * saying the offer came down while the site still shows it. And the delete is
 * conditional on the save the operator saw, so a save landing between the read
 * and the delete stays.
 */
describe("a delete that throws, and a save that lands mid-takedown", () => {
  /** Installs a store over the default memory one; `remove` and `get` can be swapped per test. */
  async function wrapStore(over: (base: SiteOffersTable) => Partial<SiteOffersTable>): Promise<void> {
    installMemorySiteOffersForTests(null);
    const base = memorySiteOffers();
    installMemorySiteOffersForTests({ ...base, ...over(base) });
    await base.put(SLUG, { offerText: "$50 off a furnace tune-up", price: "$50 off", terms: null, startsOn: "2026-11-20", endsOn: "2026-12-31", setBy: "acct_owner", at: new Date("2026-11-20T15:00:00.000Z") });
    await base.put(OTHER, { offerText: "$25 off a duct cleaning", price: null, terms: null, startsOn: "2026-11-20", endsOn: "2026-12-31", setBy: "acct_owner", at: new Date("2026-11-20T15:00:00.000Z") });
  }
  const notice = () => offerTakedownNotice(SLUG, { ledger, store: memorySiteOffers() });

  it("throws without removing: failed, the offer still serves, logged as a failed attempt, and the owner is told nothing", async () => {
    await wrapStore(() => ({ remove: async () => Promise.reject(new Error("socket hang up")) }));
    const res = await post(await fields());
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=failed&slug=${SLUG}`);
    expect((await memorySiteOffers().get(SLUG))?.offerText).toBe("$50 off a furnace tune-up");
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]!.action).toBe(OFFER_TAKEDOWN_FAILED_AUDIT);
    expect(auditRows[0]!.operatorId).toBe(operatorId);
    expect(auditRows[0]!.detail).toMatchObject({ removed: false, replaced: false, error: "Error", reason: "claim" });
    expect(await notice()).toBeNull();
  });

  it("after a failed attempt, the owner replacing or removing the offer themselves still shows no takedown note", async () => {
    await wrapStore(() => ({ remove: async () => Promise.reject(new Error("socket hang up")) }));
    await post(await fields());
    installMemorySiteOffersForTests(null); // the owner's own store, working
    await putOffer(SLUG, "$40 off a tune-up", new Date(Date.now() + 1000));
    expect(await notice()).toBeNull();
    await memorySiteOffers().remove(SLUG);
    expect(await notice()).toBeNull();
  });

  it("removes the row and then throws: confirmed gone on the re-read, logged as the takedown, the owner is told", async () => {
    await wrapStore((base) => ({
      remove: async (slug, only) => {
        await base.remove(slug, only);
        throw new Error("timeout after commit");
      },
    }));
    const res = await post(await fields());
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=done&slug=${SLUG}`);
    expect(await memorySiteOffers().get(SLUG)).toBeNull();
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]!.action).toBe(OFFER_TAKEDOWN_AUDIT);
    expect(auditRows[0]!.detail).toMatchObject({ removed: true, confirmedOnRecheck: true, error: "Error" });
    expect((await notice())?.kind).toBe("down");
    expect((await memorySiteOffers().get(OTHER))?.offerText).toBe("$25 off a duct cleaning");
  });

  it("throws and the re-read fails too: unknown, logged as a failed attempt, and the owner is told nothing", async () => {
    let reads = 0;
    await wrapStore((base) => ({
      get: async (slug) => {
        reads += 1;
        if (reads > 2) throw new Error("still down"); // fields() and the writer's first read succeed
        return base.get(slug);
      },
      remove: async () => Promise.reject(new Error("socket hang up")),
    }));
    const res = await post(await fields());
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=unknown&slug=${SLUG}`);
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]!.action).toBe(OFFER_TAKEDOWN_FAILED_AUDIT);
    expect(auditRows[0]!.detail).toMatchObject({ removed: "unknown", error: "Error", recheck: "Error" });
    installMemorySiteOffersForTests(null);
    expect(await notice()).toBeNull();
  });

  it("a newer save landing between the read and the delete stays up: changed, nothing logged", async () => {
    await wrapStore((base) => ({
      remove: async (slug, only) => {
        await base.put(slug, { offerText: "$45 off a tune-up", price: "$45 off", terms: null, startsOn: "2026-11-20", endsOn: "2026-12-31", setBy: "acct_owner", at: new Date("2026-11-22T15:00:00.000Z") });
        return base.remove(slug, only);
      },
    }));
    const res = await post(await fields());
    expect(location(res)).toBe(`/ops/businesses/offers?takedown=changed&slug=${SLUG}`);
    expect((await memorySiteOffers().get(SLUG))?.offerText).toBe("$45 off a tune-up");
    expect(auditRows).toEqual([]);
    expect(await notice()).toBeNull();
  });

  it("backstop: a takedown row whose exact save is still stored shows the owner nothing", async () => {
    const current = await memorySiteOffers().get(SLUG);
    auditRows.push({
      operatorId,
      action: OFFER_TAKEDOWN_AUDIT,
      target: SLUG,
      detail: { slug: SLUG, offer: { offerText: current!.offerText, offerUpdatedAt: current!.updatedAt }, reason: "claim", note: null, removed: true },
      at: new Date().toISOString(),
    });
    expect(await notice()).toBeNull();
  });
});
