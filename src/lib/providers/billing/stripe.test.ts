/**
 * The Stripe adapter against a scripted `fetch`: nothing leaves the process
 * and no key is real. Pins the gate (no key, a live key without
 * BILLING_LIVE_ENABLED, a live session under a test key: refused before any
 * request), the exact requests each lifecycle call makes (method, path,
 * query, form body, pinned version, idempotency key only on POST), pause
 * behavior `void`, the void of open invoices after an immediate cancel, the
 * retry and reconcile rules, and that no key or Stripe message reaches a log
 * line or an error.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { isBillingError, type BillingError } from "./errors";
import type { BillingLogRecord } from "./log";
import { STRIPE_API_VERSION, stripeBillingProvider, type StripeBillingOptions } from "./stripe";

const TEST_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
const LIVE_KEY = "sk_live_51FAKEliveKeyNeverReal0123456789";
const SESSION = "cs_test_a1B2c3D4";
const SUB = "sub_1TESTsubscription";
const NOW = new Date("2026-09-27T12:00:00.000Z");
const unix = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const PERIOD_END = unix("2026-10-27T12:00:00.000Z");

interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: string | null;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: SUB,
    object: "subscription",
    livemode: false,
    status: "active",
    cancel_at: null,
    cancel_at_period_end: false,
    canceled_at: null,
    ended_at: null,
    pause_collection: null,
    customer: "cus_PRIVATE",
    items: { object: "list", data: [{ id: "si_1", current_period_end: PERIOD_END }] },
    ...overrides,
  };
}

function session(overrides: Record<string, unknown> = {}) {
  return { id: SESSION, object: "checkout.session", livemode: false, subscription: subscription(), customer_details: { email: "owner@private.example", name: "Owner Name" }, ...overrides };
}

type Handler = (req: Req, n: number) => Response | Promise<Response>;

function harness(handler: Handler, options: Partial<StripeBillingOptions> = {}) {
  const requests: Req[] = [];
  const logs: BillingLogRecord[] = [];
  const sleeps: number[] = [];
  let keys = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
    };
    requests.push(req);
    return handler(req, requests.length);
  }) as typeof fetch;
  const billing = stripeBillingProvider({
    env: { STRIPE_SECRET_KEY: TEST_KEY },
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
    idempotencyKey: () => `idem-${(keys += 1)}`,
    now: () => NOW,
    ...options,
  });
  return { billing, requests, logs, sleeps };
}

/**
 * A Stripe that answers the reads and hands every mutation to `mutate`.
 * `invoices` answers the open invoice list, `drafts` the draft list, `items`
 * the customer's pending invoice items.
 */
function world(
  mutate: Handler,
  reads: { session?: unknown; invoices?: unknown[]; drafts?: unknown[]; items?: unknown[]; subscription?: unknown; preview?: () => Response } = {},
): Handler {
  return (req, n) => {
    if (req.method === "POST" && req.path === "/v1/invoices/create_preview") {
      return reads.preview ? reads.preview() : json({ id: "upcoming_in_1", object: "invoice", livemode: false, amount_due: 4900, next_payment_attempt: PERIOD_END, customer_email: "owner@private.example" });
    }
    if (req.method === "GET" && req.path === `/v1/checkout/sessions/${SESSION}`) return json(reads.session ?? session());
    if (req.method === "GET" && req.path === "/v1/invoices") {
      const data = req.query.get("status") === "draft" ? (reads.drafts ?? []) : (reads.invoices ?? []);
      return json({ object: "list", data, has_more: false });
    }
    if (req.method === "GET" && req.path === "/v1/invoiceitems") return json({ object: "list", data: reads.items ?? [], has_more: false });
    if (req.method === "GET" && req.path === `/v1/subscriptions/${SUB}`) return json(reads.subscription ?? subscription());
    return mutate(req, n);
  };
}

async function refusal(run: () => Promise<unknown>): Promise<BillingError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(isBillingError(error)).toBe(true);
  return error as BillingError;
}

const mutations = (requests: Req[]) => requests.filter((r) => r.method !== "GET");

describe("the gate: refused before any request", () => {
  const calls = (billing: ReturnType<typeof harness>["billing"]) => [
    () => billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" }),
    () => billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }),
    () => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }),
    () => billing.subscriptions.resume({ sessionId: SESSION }),
  ];

  it("STRIPE_SECRET_KEY unset, empty or not a secret key: not_configured, no request, and the value is never echoed", async () => {
    for (const env of [{}, { STRIPE_SECRET_KEY: "" }, { STRIPE_SECRET_KEY: "   " }, { STRIPE_SECRET_KEY: "pk_test_publishable123" }, { STRIPE_SECRET_KEY: "whsec_abc123" }]) {
      const { billing, requests } = harness(() => json({}), { env });
      for (const call of calls(billing)) {
        const error = await refusal(call);
        expect(error.kind, JSON.stringify(env)).toBe("not_configured");
        expect(error.message).not.toMatch(/pk_test_|whsec_/);
      }
      expect(requests).toEqual([]);
    }
  });

  it("a live key is refused live_disabled unless BILLING_LIVE_ENABLED is exactly true", async () => {
    for (const flag of [undefined, "", "false", "TRUE", "1", "yes", "true please"]) {
      for (const key of [LIVE_KEY, "rk_live_51restrictedLive0123"]) {
        const { billing, requests } = harness(() => json({}), { env: { STRIPE_SECRET_KEY: key, BILLING_LIVE_ENABLED: flag } });
        for (const call of calls(billing)) expect((await refusal(call)).kind, `${key.slice(0, 8)} ${String(flag)}`).toBe("live_disabled");
        expect(requests).toEqual([]);
      }
    }
    const on = harness(world(() => json(subscription({ status: "canceled", ended_at: unix("2026-09-27T12:00:00Z") }))), {
      env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: " true " },
    });
    await on.billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" });
    expect(on.requests[0]!.headers.get("authorization")).toBe(`Bearer ${LIVE_KEY}`);
  });

  it("a live-mode session id, session or subscription under a test key is refused live_disabled, and nothing is mutated", async () => {
    const liveId = harness(() => json({}));
    expect((await refusal(() => liveId.billing.subscriptions.cancel({ sessionId: "cs_live_abc123", timing: "immediately" }))).kind).toBe("live_disabled");
    expect(liveId.requests).toEqual([]);

    const liveSession = harness(world(() => json({}), { session: session({ livemode: true }) }));
    expect((await refusal(() => liveSession.billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" }))).kind).toBe("live_disabled");
    expect(mutations(liveSession.requests)).toEqual([]);

    const liveSub = harness(world(() => json({}), { session: session({ subscription: subscription({ livemode: true }) }) }));
    expect((await refusal(() => liveSub.billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).kind).toBe("live_disabled");
    expect(mutations(liveSub.requests)).toEqual([]);
  });

  it("malformed arguments are invalid_request before any request: no hidden cancel timing, no undefined resume date", async () => {
    const { billing, requests } = harness(() => json({}));
    const bad = [
      () => billing.subscriptions.cancel({ sessionId: SESSION } as never),
      () => billing.subscriptions.cancel({ sessionId: SESSION, timing: "end_of_month" } as never),
      () => billing.subscriptions.cancel({ sessionId: "sub_123", timing: "immediately" }),
      () => billing.subscriptions.cancel({ sessionId: "cs_test_../../v1/customers", timing: "immediately" }),
      () => billing.subscriptions.pause({ sessionId: SESSION } as never),
      () => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: new Date("2026-09-01T00:00:00Z") }),
      () => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: new Date("nope") }),
      () => billing.subscriptions.resume({ sessionId: "" }),
    ];
    for (const call of bad) expect((await refusal(call)).kind).toBe("invalid_request");
    expect(requests).toEqual([]);
  });
});

describe("cancel", () => {
  it("immediately: reads the session with the subscription expanded, DELETEs with invoice_now=false and prorate=false in the query, then voids every open invoice", async () => {
    const ended = unix("2026-09-27T12:00:01Z");
    const { billing, requests } = harness(
      world(
        (req) => {
          if (req.method === "DELETE") return json(subscription({ status: "canceled", canceled_at: ended, ended_at: ended }));
          if (req.method === "POST" && /^\/v1\/invoices\/in_\w+\/void$/.test(req.path)) return json({ id: req.path.split("/")[3], status: "void" });
          return json({}, 404);
        },
        { invoices: [{ id: "in_open1", status: "open" }, { id: "in_open2", status: "open" }] },
      ),
    );
    const result = await billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" });
    expect(result).toEqual({ sessionId: SESSION, timing: "immediately", effectiveAt: new Date(ended * 1000), voidedInvoices: 2, changed: true, test: true });

    const [read, del, list, void1, void2, ...rest] = requests;
    expect(rest).toEqual([]);
    expect(read!.method).toBe("GET");
    expect(read!.path).toBe(`/v1/checkout/sessions/${SESSION}`);
    expect(read!.query.getAll("expand[]")).toEqual(["subscription"]);
    for (const req of requests) {
      expect(req.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
      expect(req.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
    }
    expect(read!.headers.get("idempotency-key")).toBeNull();

    expect(del!.method).toBe("DELETE");
    expect(del!.path).toBe(`/v1/subscriptions/${SUB}`);
    expect(Object.fromEntries(del!.query)).toEqual({ invoice_now: "false", prorate: "false" });
    expect(del!.body).toBeNull();
    expect(del!.headers.get("idempotency-key")).toBeNull();

    expect(list!.method).toBe("GET");
    expect(list!.path).toBe("/v1/invoices");
    expect(Object.fromEntries(list!.query)).toEqual({ subscription: SUB, status: "open", limit: "100" });

    expect([void1!.method, void1!.path, void1!.body]).toEqual(["POST", "/v1/invoices/in_open1/void", ""]);
    expect([void2!.method, void2!.path]).toEqual(["POST", "/v1/invoices/in_open2/void"]);
    expect(void1!.headers.get("idempotency-key")).toBe("idem-1");
    expect(void2!.headers.get("idempotency-key")).toBe("idem-2");
  });

  it("immediately, already canceled: no DELETE, changed false, and a leftover open invoice is still voided (a repeated click finishes the job)", async () => {
    const ended = unix("2026-09-20T00:00:00Z");
    const { billing, requests } = harness(
      world((req) => (req.method === "POST" ? json({ id: "in_left" }) : json({}, 404)), {
        session: session({ subscription: subscription({ status: "canceled", ended_at: ended, canceled_at: ended }) }),
        invoices: [{ id: "in_left", status: "open" }],
      }),
    );
    const result = await billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" });
    expect(result).toMatchObject({ changed: false, voidedInvoices: 1, effectiveAt: new Date(ended * 1000) });
    expect(mutations(requests).map((r) => `${r.method} ${r.path}`)).toEqual(["POST /v1/invoices/in_left/void"]);
  });

  it("immediately: a cancel that landed but could not void says so by code (invoices_not_voided), with no Stripe message", async () => {
    let canceled = false;
    const handler: Handler = (req) => {
      if (req.method === "GET" && req.path.startsWith("/v1/checkout/sessions/"))
        return json(session({ subscription: subscription(canceled ? { status: "canceled", ended_at: unix("2026-09-27T12:00:00Z") } : {}) }));
      if (req.method === "GET" && req.path === "/v1/invoices") return json({ data: [{ id: "in_1", status: "open" }], has_more: false });
      if (req.method === "DELETE") {
        canceled = true;
        return json(subscription({ status: "canceled", ended_at: unix("2026-09-27T12:00:00Z") }));
      }
      return json({ error: { type: "invalid_request_error", code: "invoice_not_open", message: "owner@private.example" } }, 400);
    };
    const first = harness(handler);
    const error = await refusal(() => first.billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" }));
    expect(error).toMatchObject({ code: "invoices_not_voided", kind: "invalid_request", status: 400 });
    expect(error.message).not.toContain("private.example");
    expect(canceled).toBe(true);
  });

  it("at_period_end: one POST of exactly cancel_at_period_end=true with an idempotency key, effective at cancel_at, no void", async () => {
    const cancelAt = PERIOD_END;
    const { billing, requests } = harness(
      world((req) => (req.method === "POST" && req.path === `/v1/subscriptions/${SUB}` ? json(subscription({ cancel_at_period_end: true, cancel_at: cancelAt })) : json({}, 404))),
    );
    const result = await billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" });
    expect(result).toEqual({ sessionId: SESSION, timing: "at_period_end", effectiveAt: new Date(cancelAt * 1000), voidedInvoices: 0, changed: true, test: true });
    const [post, ...rest] = mutations(requests);
    expect(rest).toEqual([]);
    expect(post!.body).toBe("cancel_at_period_end=true");
    expect(post!.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(post!.headers.get("idempotency-key")).toBe("idem-1");
    expect(requests.some((r) => r.path === "/v1/invoices")).toBe(false);
  });

  it("at_period_end: falls back to the latest item current_period_end, and an already scheduled cancel changes nothing", async () => {
    const later = PERIOD_END + 86_400;
    const fallback = harness(
      world(() =>
        json(subscription({ cancel_at_period_end: true, cancel_at: null, items: { data: [{ current_period_end: PERIOD_END }, { current_period_end: later }] } })),
      ),
    );
    expect((await fallback.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" })).effectiveAt).toEqual(new Date(later * 1000));

    const scheduled = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END }) }) }));
    expect(await scheduled.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" })).toMatchObject({ changed: false, effectiveAt: new Date(PERIOD_END * 1000) });
    expect(mutations(scheduled.requests)).toEqual([]);
  });

  it("at_period_end on a canceled subscription, and any call on a session with no subscription, refuse by code without a write", async () => {
    const canceled = harness(world(() => json({}), { session: session({ subscription: subscription({ status: "canceled", ended_at: 1 }) }) }));
    expect(await refusal(() => canceled.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }))).toMatchObject({ kind: "invalid_request", code: "subscription_canceled" });
    expect(mutations(canceled.requests)).toEqual([]);

    const none = harness(world(() => json({}), { session: session({ subscription: null }) }));
    expect(await refusal(() => none.billing.subscriptions.resume({ sessionId: SESSION }))).toMatchObject({ kind: "invalid_request", code: "no_subscription" });
    expect(mutations(none.requests)).toEqual([]);
  });

  it("a session Stripe does not know is unknown_session", async () => {
    const { billing } = harness(() => json({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such checkout.session" } }, 404));
    expect((await refusal(() => billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" }))).kind).toBe("unknown_session");
  });

  it("an unexpanded subscription id is read with a second GET", async () => {
    const { billing, requests } = harness(
      world((req) => (req.method === "POST" ? json(subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END })) : json({}, 404)), { session: session({ subscription: SUB }) }),
    );
    await billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" });
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /v1/checkout/sessions/${SESSION}`,
      `GET /v1/subscriptions/${SUB}`,
      "GET /v1/invoiceitems",
      `POST /v1/subscriptions/${SUB}`,
    ]);
  });
});

describe("pause and resume", () => {
  it("pause pins behavior void and the resume date as a unix timestamp, after checking for open invoices", async () => {
    const resumesAt = new Date("2026-11-01T00:00:00.000Z");
    const { billing, requests } = harness(
      world((req) => (req.method === "POST" ? json(subscription({ pause_collection: { behavior: "void", resumes_at: unix(resumesAt.toISOString()) } })) : json({}, 404))),
    );
    const result = await billing.subscriptions.pause({ sessionId: SESSION, resumesAt });
    expect(result).toEqual({ sessionId: SESSION, resumesAt, changed: true, test: true });
    const list = requests.find((r) => r.path === "/v1/invoices")!;
    expect(Object.fromEntries(list.query)).toEqual({ subscription: SUB, status: "open", limit: "1" });
    const [post, ...rest] = mutations(requests);
    expect(rest).toEqual([]);
    expect(post!.path).toBe(`/v1/subscriptions/${SUB}`);
    expect(Object.fromEntries(new URLSearchParams(post!.body!))).toEqual({ "pause_collection[behavior]": "void", "pause_collection[resumes_at]": String(unix(resumesAt.toISOString())) });
    expect(post!.headers.get("idempotency-key")).toBe("idem-1");
  });

  it("an open-ended pause sends behavior void alone, and clears a resume date an earlier pause set", async () => {
    const fresh = harness(world((req) => (req.method === "POST" ? json(subscription({ pause_collection: { behavior: "void", resumes_at: null } })) : json({}, 404))));
    expect(await fresh.billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null })).toMatchObject({ resumesAt: null, changed: true });
    expect(mutations(fresh.requests)[0]!.body).toBe(new URLSearchParams([["pause_collection[behavior]", "void"]]).toString());

    const dated = harness(
      world((req) => (req.method === "POST" ? json(subscription({ pause_collection: { behavior: "void", resumes_at: null } })) : json({}, 404)), {
        session: session({ subscription: subscription({ pause_collection: { behavior: "void", resumes_at: unix("2026-11-01T00:00:00Z") } }) }),
      }),
    );
    await dated.billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null });
    expect(Object.fromEntries(new URLSearchParams(mutations(dated.requests)[0]!.body!))).toEqual({ "pause_collection[behavior]": "void", "pause_collection[resumes_at]": "" });
  });

  it("a pause is refused open_invoice while an unpaid invoice exists, because Stripe keeps retrying it during a pause", async () => {
    const { billing, requests } = harness(world(() => json({}), { invoices: [{ id: "in_due", status: "open" }] }));
    expect(await refusal(() => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "open_invoice" });
    expect(mutations(requests)).toEqual([]);
  });

  it("the same pause again changes nothing; a canceled subscription cannot be paused", async () => {
    const same = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ pause_collection: { behavior: "void", resumes_at: null } }) }) }));
    expect(await same.billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null })).toMatchObject({ changed: false });
    expect(mutations(same.requests)).toEqual([]);

    const canceled = harness(world(() => json({}), { session: session({ subscription: subscription({ status: "canceled", ended_at: 1 }) }) }));
    expect(await refusal(() => canceled.billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).toMatchObject({ code: "subscription_canceled" });
  });

  it("resume unsets pause_collection with an empty value; a subscription that is not paused changes nothing", async () => {
    const paused = harness(
      world((req) => (req.method === "POST" ? json(subscription({ pause_collection: null })) : json({}, 404)), {
        session: session({ subscription: subscription({ pause_collection: { behavior: "void", resumes_at: null } }) }),
      }),
    );
    expect(await paused.billing.subscriptions.resume({ sessionId: SESSION })).toEqual({ sessionId: SESSION, changed: true, test: true });
    const [post] = mutations(paused.requests);
    expect([post!.method, post!.path, post!.body]).toEqual(["POST", `/v1/subscriptions/${SUB}`, "pause_collection="]);

    const active = harness(world(() => json({}, 500)));
    expect(await active.billing.subscriptions.resume({ sessionId: SESSION })).toMatchObject({ changed: false });
    expect(mutations(active.requests)).toEqual([]);
  });
});

describe("retries, timeouts and what is logged", () => {
  it("429 then 200 on a POST: retried with jitter under the SAME idempotency key", async () => {
    const { billing, requests, sleeps } = harness(
      world((req, n) =>
        req.method === "POST" && mutations(requests).length === 1
          ? json({ error: { type: "invalid_request_error", code: "rate_limit" } }, 429)
          : json(subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END + n * 0 })),
      ),
    );
    await billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" });
    const posts = mutations(requests);
    expect(posts).toHaveLength(2);
    expect(posts.map((p) => p.headers.get("idempotency-key"))).toEqual(["idem-1", "idem-1"]);
    expect(sleeps).toEqual([125]);
  });

  it("5xx on every attempt surfaces upstream after maxAttempts; Stripe-Should-Retry: false stops at once; 401 is never retried", async () => {
    const down = harness(() => json({ error: { type: "api_error" } }, 503), { maxAttempts: 3 });
    const error = await refusal(() => down.billing.subscriptions.resume({ sessionId: SESSION }));
    expect([error.kind, error.attempts]).toEqual(["upstream", 3]);
    expect(down.requests).toHaveLength(3);

    const told = harness(() => json({ error: { type: "api_error" } }, 500, { "stripe-should-retry": "false" }));
    await refusal(() => told.billing.subscriptions.resume({ sessionId: SESSION }));
    expect(told.requests).toHaveLength(1);

    const denied = harness(() => json({ error: { type: "invalid_request_error" } }, 401));
    expect((await refusal(() => denied.billing.subscriptions.resume({ sessionId: SESSION }))).kind).toBe("unauthorized");
    expect(denied.requests).toHaveLength(1);
  });

  it("a timeout is a timeout, retried", async () => {
    const { billing, requests } = harness(() => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    });
    const error = await refusal(() => billing.subscriptions.resume({ sessionId: SESSION }));
    expect(error.kind).toBe("timeout");
    expect(requests).toHaveLength(3);
  });

  it("a DELETE whose answer was lost is reconciled by reading the subscription, and not sent twice", async () => {
    let deletes = 0;
    const { billing, requests } = harness((req) => {
      if (req.path.startsWith("/v1/checkout/sessions/")) return json(session());
      if (req.method === "DELETE") {
        deletes += 1;
        throw new TypeError("socket hang up");
      }
      if (req.method === "GET" && req.path === `/v1/subscriptions/${SUB}`) return json(subscription({ status: "canceled", ended_at: unix("2026-09-27T12:00:00Z") }));
      if (req.path === "/v1/invoices") return json({ data: [], has_more: false });
      return json({}, 404);
    });
    const result = await billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" });
    expect(result).toMatchObject({ changed: true, voidedInvoices: 0 });
    expect(deletes).toBe(1);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /v1/checkout/sessions/${SESSION}`,
      `DELETE /v1/subscriptions/${SUB}`,
      `GET /v1/subscriptions/${SUB}`,
      "GET /v1/invoices",
    ]);
  });

  it("no key, no Stripe message, no customer detail reaches a log line or an error; Stripe's code does", async () => {
    const { billing, logs } = harness(() =>
      json({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such session for owner@private.example (Owner Name)" } }, 400),
    );
    const error = await refusal(() => billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" }));
    const surfaces = JSON.stringify(logs) + error.message + String(error.stack);
    for (const secret of [TEST_KEY, "private.example", "Owner Name", "cus_PRIVATE"]) expect(surfaces).not.toContain(secret);
    expect(error.message).toContain("resource_missing");
    expect(logs.at(-1)).toMatchObject({ event: "billing.error", op: "retrieveSession", errorKind: "invalid_request", status: 400, stripeCode: "resource_missing", mode: "test", sessionId: SESSION });
  });
});

describe("inspect, and the L4, L4a and L6 refusals (ADR-0025 owed items)", () => {
  const gets = (requests: Req[]) => requests.filter((r) => r.method === "GET");

  it("inspect: the session, open invoices (limit 10), draft invoices and pending items (limit 1), then the next invoice preview; the preview is the only POST", async () => {
    const { billing, requests, logs } = harness(world(() => json({}, 500)));
    const result = await billing.subscriptions.inspect({ sessionId: SESSION });
    expect(result).toEqual({
      live: false,
      nextChargeAt: new Date(PERIOD_END * 1000),
      nextPaymentAttemptAt: null,
      sessionId: SESSION,
      status: "active",
      paused: false,
      resumesAt: null,
      cancelAtPeriodEnd: false,
      cancelAt: null,
      cancelScheduled: false,
      hasOpenInvoice: false,
      hasDraftInvoice: false,
      hasPendingItems: false,
      test: true,
    });
    expect(mutations(requests).map((r) => `${r.method} ${r.path} ${r.body}`)).toEqual([`POST /v1/invoices/create_preview subscription=${SUB}`]);
    expect(requests.map((r) => `${r.method} ${r.path}?${r.query.toString()}`)).toEqual([
      `GET /v1/checkout/sessions/${SESSION}?expand%5B%5D=subscription`,
      `GET /v1/invoices?subscription=${SUB}&status=open&limit=10`,
      `GET /v1/invoices?subscription=${SUB}&status=draft&limit=1`,
      "GET /v1/invoiceitems?customer=cus_PRIVATE&pending=true&limit=1",
      "POST /v1/invoices/create_preview?",
    ]);
    for (const r of requests) {
      expect(r.headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
      expect(r.headers.get("idempotency-key")).toBe(r.method === "POST" ? "idem-1" : null);
    }
    // The customer id is an identifier Stripe hands us; it never reaches a log line.
    expect(JSON.stringify(logs)).not.toContain("cus_PRIVATE");
  });

  it("inspect reports past_due, a dated pause, a scheduled cancel by either route, and every invoice fact", async () => {
    const resumes = unix("2026-11-01T00:00:00Z");
    const busy = harness(
      world(() => json({}, 500), {
        session: session({ subscription: subscription({ status: "past_due", pause_collection: { behavior: "void", resumes_at: resumes }, cancel_at_period_end: true, cancel_at: PERIOD_END }) }),
        invoices: [{ id: "in_open", status: "open" }],
        drafts: [{ id: "in_draft", status: "draft" }],
        items: [{ id: "ii_pending" }],
      }),
    );
    expect(await busy.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({
      status: "past_due",
      paused: true,
      resumesAt: new Date(resumes * 1000),
      cancelAtPeriodEnd: true,
      cancelAt: new Date(PERIOD_END * 1000),
      cancelScheduled: true,
      hasOpenInvoice: true,
      hasDraftInvoice: true,
      hasPendingItems: true,
    });

    // A cancel_at date without the flag is a scheduled cancel too.
    const dated = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ cancel_at: PERIOD_END }) }) }));
    expect(await dated.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ cancelAtPeriodEnd: false, cancelScheduled: true, cancelAt: new Date(PERIOD_END * 1000) });

    // Ended: nothing is scheduled any more.
    const ended = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ status: "canceled", cancel_at_period_end: true, cancel_at: PERIOD_END, ended_at: PERIOD_END }) }) }));
    expect(await ended.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ status: "canceled", cancelScheduled: false, cancelAt: null });
  });

  it("inspect fails closed: an unknown status or no customer is malformed_response, and a failed read throws rather than reading as none", async () => {
    const odd = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ status: "frozen" }) }) }));
    expect((await refusal(() => odd.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("malformed_response");

    const noCustomer = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ customer: undefined }) }) }));
    expect((await refusal(() => noCustomer.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("malformed_response");

    const down = harness((req, n) => (req.path === "/v1/invoiceitems" ? json({ error: { type: "api_error" } }, 503) : world(() => json({}, 500))(req, n)));
    expect((await refusal(() => down.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("upstream");
  });

  it("inspect's charge dates come from the provider: the earliest open invoice retry, and the preview's next attempt; ended or paused skips the preview", async () => {
    const retry = unix("2026-09-30T12:00:00Z");
    const later = unix("2026-10-03T12:00:00Z");
    const pastDue = harness(
      world(() => json({}, 500), {
        session: session({ subscription: subscription({ status: "past_due" }) }),
        invoices: [
          { id: "in_newer", status: "open", next_payment_attempt: later },
          { id: "in_older", status: "open", next_payment_attempt: retry },
          { id: "in_none", status: "open", next_payment_attempt: null },
        ],
      }),
    );
    expect(await pastDue.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({
      status: "past_due",
      live: false,
      nextPaymentAttemptAt: new Date(retry * 1000),
      nextChargeAt: new Date(PERIOD_END * 1000),
    });

    const noRetry = harness(world(() => json({}, 500), { invoices: [{ id: "in_open", status: "open", next_payment_attempt: null }] }));
    expect(await noRetry.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ hasOpenInvoice: true, nextPaymentAttemptAt: null });

    for (const sub of [subscription({ pause_collection: { behavior: "void", resumes_at: null } }), subscription({ status: "canceled", ended_at: PERIOD_END })]) {
      const skipped = harness(world(() => json({}, 500), { session: session({ subscription: sub }) }));
      expect(await skipped.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ nextChargeAt: null });
      expect(mutations(skipped.requests)).toEqual([]);
    }
  });

  it("waitingBill: one bill is stated from Stripe's own amount and period; anything one amount cannot state is unclear; a failed list throws", async () => {
    const line = { period: { start: PERIOD_END - 2_678_400, end: PERIOD_END } };
    const bill = (over: Record<string, unknown> = {}) => ({
      currency: "usd",
      amount_remaining: 14_900,
      auto_advance: true,
      collection_method: "charge_automatically",
      billing_reason: "subscription_cycle",
      parent: { subscription_details: { subscription: SUB } },
      lines: { data: [line] },
      ...over,
    });
    const separate = bill({ amount_remaining: 2_500, billing_reason: "manual", parent: null });
    const read = (open: unknown[], draft: unknown[] = [], items: unknown[] = [], sub: Record<string, unknown> = {}) =>
      harness((r) => {
        if (r.path.startsWith("/v1/checkout/sessions/")) return json(session({ subscription: subscription(sub) }));
        if (r.path === "/v1/invoiceitems") return json({ data: items });
        expect(r.query.get("customer")).toBe("cus_PRIVATE");
        return json({ data: r.query.get("status") === "open" ? open : draft });
      }).billing.subscriptions.waitingBill({ sessionId: SESSION });
    const planEndsAt = new Date(PERIOD_END * 1000);
    expect(await read([])).toEqual({ kind: "none" });
    expect(await read([bill({ amount_remaining: 0 })])).toEqual({ kind: "none" });
    expect(await read([], [bill({ amount_remaining: 9_900 })])).toEqual({ kind: "plan", amountCents: 9_900, periodStart: new Date(line.period.start * 1000), planEndsAt });
    expect(await read([separate])).toEqual({ kind: "separate", amountCents: 2_500, planEndsAt });
    for (const unclear of [
      read([bill(), separate]),
      read([separate], [], [{ id: "ii_1" }]),
      read([bill({ auto_advance: false })]),
      read([bill({ collection_method: "send_invoice" })]),
      read([bill({ billing_reason: "subscription_update" })]),
      read([bill({ parent: { subscription_details: { subscription: "sub_other" } } })]),
    ]) {
      expect(await unclear).toEqual({ kind: "unclear" });
    }
    // An ended plan's own draft is never charged; a separate one is.
    expect(await read([], [bill()], [], { status: "canceled" })).toEqual({ kind: "none" });
    expect(await read([], [bill(), separate], [], { status: "canceled" })).toEqual({ kind: "separate", amountCents: 2_500, planEndsAt });
    const failing = harness((r) => (r.path.startsWith("/v1/checkout/sessions/") ? json(session()) : json({ error: { type: "invalid_request_error" } }, 400)));
    await expect(failing.billing.subscriptions.waitingBill({ sessionId: SESSION })).rejects.toMatchObject({ name: "BillingError" });
  });

  it("lastBillLetGo: only a plan its failed retries ended, with nothing left that Stripe would charge", async () => {
    const own = { currency: "usd", amount_remaining: 14_900, auto_advance: false, parent: { subscription_details: { subscription: SUB } }, lines: { data: [] } };
    const ended = { status: "canceled", cancellation_details: { reason: "payment_failed" } };
    const read = (sub: Record<string, unknown>, open: unknown[] = [own], draft: unknown[] = [], items: unknown[] = [], more = false) => {
      const h = harness((r) => {
        if (r.path.startsWith("/v1/checkout/sessions/")) return json(session({ subscription: subscription(sub) }));
        if (r.path === "/v1/invoiceitems") return json({ data: items });
        return json({ data: r.query.get("status") === "open" ? open : draft, has_more: more });
      });
      return h.billing.subscriptions.lastBillLetGo({ sessionId: SESSION }).then((answer) => {
        expect(mutations(h.requests)).toEqual([]);
        return answer;
      });
    };
    expect(await read(ended)).toBe(true);
    expect(await read(ended, [], [own])).toBe(true);
    // Uncollectible or void bills are in neither list.
    expect(await read(ended, [])).toBe(true);
    for (const kept of [
      read({ status: "past_due" }),
      read({ status: "unpaid", cancellation_details: { reason: "payment_failed" } }),
      read({ status: "canceled" }),
      read({ status: "canceled", cancellation_details: null }),
      read({ status: "canceled", cancellation_details: { reason: null } }),
      read({ status: "canceled", cancellation_details: { reason: "cancellation_requested" } }),
      read({ status: "canceled", cancellation_details: { reason: "payment_disputed" } }),
      read(ended, [{ ...own, auto_advance: true }]),
      read(ended, [{ ...own, auto_advance: null }]),
      read(ended, [own, { ...own, parent: null }]),
      read(ended, [], [{ ...own, parent: null }]),
      read(ended, [own], [], [{ id: "ii_1" }]),
      read(ended, [own], [], [], true),
    ]) {
      expect(await kept).toBe(false);
    }
    const failing = harness((r) => (r.path.startsWith("/v1/checkout/sessions/") ? json(session({ subscription: subscription(ended) })) : json({ error: { type: "invalid_request_error" } }, 400)));
    await expect(failing.billing.subscriptions.lastBillLetGo({ sessionId: SESSION })).rejects.toMatchObject({ name: "BillingError" });
  });

  it("inspect: no upcoming invoice, nothing due or no attempt named is no charge; any other preview failure throws, never reads as none", async () => {
    const none = harness(world(() => json({}, 500), { preview: () => json({ error: { code: "invoice_upcoming_none", message: "no upcoming invoice" } }, 404) }));
    expect(await none.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ nextChargeAt: null });

    for (const body of [{ livemode: false, amount_due: 0, next_payment_attempt: PERIOD_END }, { livemode: false, amount_due: 4900, next_payment_attempt: null }]) {
      const empty = harness(world(() => json({}, 500), { preview: () => json(body) }));
      expect(await empty.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ nextChargeAt: null });
    }

    const down = harness(world(() => json({}, 500), { preview: () => json({ error: { type: "api_error" } }, 503) }));
    expect((await refusal(() => down.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("upstream");
    const missing = harness(world(() => json({}, 500), { preview: () => json({ error: { code: "resource_missing" } }, 404) }));
    expect((await refusal(() => missing.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("invalid_request");
  });

  it("inspect: live is the subscription's own livemode; a live preview under a test key is refused live_disabled", async () => {
    const liveSession = session({ livemode: true, subscription: subscription({ livemode: true }) });
    const on = harness(world(() => json({}, 500), { session: liveSession, preview: () => json({ livemode: true, amount_due: 4900, next_payment_attempt: PERIOD_END }) }), {
      env: { STRIPE_SECRET_KEY: LIVE_KEY, BILLING_LIVE_ENABLED: "true" },
    });
    expect(await on.billing.subscriptions.inspect({ sessionId: SESSION })).toMatchObject({ live: true, test: false });

    const mixed = harness(world(() => json({}, 500), { preview: () => json({ livemode: true, amount_due: 4900, next_payment_attempt: PERIOD_END }) }));
    expect((await refusal(() => mixed.billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("live_disabled");
  });

  it("inspect passes the same gate: a live key without BILLING_LIVE_ENABLED makes no request", async () => {
    const { billing, requests } = harness(world(() => json({})), { env: { STRIPE_SECRET_KEY: LIVE_KEY } });
    expect((await refusal(() => billing.subscriptions.inspect({ sessionId: SESSION }))).kind).toBe("live_disabled");
    expect(requests).toEqual([]);
  });

  it("L4: a pause on a subscription set to cancel (the flag, or a cancel_at date) is refused cancel_pending before any invoice read or write, even when already paused", async () => {
    for (const sub of [
      subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END }),
      subscription({ cancel_at_period_end: false, cancel_at: PERIOD_END }),
      subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END, pause_collection: { behavior: "void", resumes_at: null } }),
    ]) {
      const { billing, requests } = harness(world(() => json({}, 500), { session: session({ subscription: sub }) }));
      expect(await refusal(() => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "cancel_pending" });
      expect(requests.map((r) => r.path)).toEqual([`/v1/checkout/sessions/${SESSION}`]);
    }
  });

  it("L4a: any draft invoice refuses the pause draft_invoice; nothing voids, deletes, finalizes or pays it", async () => {
    const { billing, requests } = harness(world(() => json({}, 500), { drafts: [{ id: "in_renewal", status: "draft" }] }));
    expect(await refusal(() => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).toMatchObject({ kind: "invalid_request", code: "draft_invoice" });
    expect(mutations(requests)).toEqual([]);
    const draftRead = gets(requests).find((r) => r.path === "/v1/invoices" && r.query.get("status") === "draft")!;
    expect(Object.fromEntries(draftRead.query)).toEqual({ subscription: SUB, status: "draft", limit: "1" });
  });

  it("L4a: a failed draft list read refuses the pause; the POST is never sent", async () => {
    const { billing, requests } = harness((req, n) =>
      req.path === "/v1/invoices" && req.query.get("status") === "draft" ? json({ error: { type: "api_error" } }, 503) : world(() => json(subscription()))(req, n),
    );
    expect((await refusal(() => billing.subscriptions.pause({ sessionId: SESSION, resumesAt: null }))).kind).toBe("upstream");
    expect(mutations(requests)).toEqual([]);
  });

  it("L6: pending invoice items refuse a cancel at period end pending_charges, on a repeat too, and the POST is never sent", async () => {
    const fresh = harness(world(() => json(subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END })), { items: [{ id: "ii_proration" }] }));
    expect(await refusal(() => fresh.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }))).toMatchObject({ kind: "invalid_request", code: "pending_charges" });
    expect(mutations(fresh.requests)).toEqual([]);
    const itemsRead = gets(fresh.requests).find((r) => r.path === "/v1/invoiceitems")!;
    expect(Object.fromEntries(itemsRead.query)).toEqual({ customer: "cus_PRIVATE", pending: "true", limit: "1" });

    const repeat = harness(world(() => json({}, 500), { session: session({ subscription: subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END }) }), items: [{ id: "ii_later" }] }));
    expect((await refusal(() => repeat.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }))).code).toBe("pending_charges");

    // An immediate cancel never reads them: it voids, and sends invoice_now=false.
    const now = harness(
      world((req) => (req.method === "DELETE" ? json(subscription({ status: "canceled", ended_at: unix("2026-09-27T12:00:00Z") })) : json({}, 404)), { items: [{ id: "ii_x" }] }),
    );
    await now.billing.subscriptions.cancel({ sessionId: SESSION, timing: "immediately" });
    expect(now.requests.some((r) => r.path === "/v1/invoiceitems")).toBe(false);
  });

  it("with usage carried, our usage items let the cancel through and any other item still refuses it (#12)", async () => {
    const usage = { id: "ii_usage", metadata: { ledger_row_id: "row-1" } };
    const scheduled = () => json(subscription({ cancel_at_period_end: true, cancel_at: PERIOD_END }));
    const cancel = (items: unknown[]) => {
      const h = harness(world(scheduled, { items }), { carryPendingUsage: true });
      return { h, run: () => h.billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }) };
    };
    await expect(cancel([usage]).run()).resolves.toMatchObject({ changed: true });
    const mixed = cancel([usage, { id: "ii_other" }]);
    expect((await refusal(mixed.run)).code).toBe("pending_charges");
    expect(mutations(mixed.h.requests)).toEqual([]);
  });

  it("L6: a failed pending item read refuses; it never reads as none", async () => {
    const { billing, requests } = harness((req, n) => (req.path === "/v1/invoiceitems" ? json({ error: { type: "api_error" } }, 500) : world(() => json(subscription()))(req, n)));
    expect((await refusal(() => billing.subscriptions.cancel({ sessionId: SESSION, timing: "at_period_end" }))).kind).toBe("upstream");
    expect(mutations(requests)).toEqual([]);
  });
});

describe("ADR-0025: no billing code collects, pays or finalizes an invoice", () => {
  it("no string in the billing sources names /pay, /finalize or auto_advance, so nothing can send them", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const offenders: string[] = [];
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const source = readFileSync(join(dir, name), "utf8");
      const sf = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          if (/\/(pay|finalize)\b|auto_advance/.test(node.text)) offenders.push(`${name}: ${node.text}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(offenders).toEqual([]);
  });

  it("the scan sees a planted one (it is not vacuous)", () => {
    const sf = ts.createSourceFile("p.ts", "const p = `/v1/invoices/${id}/pay`; const q = [\"auto_advance\", \"true\"];", ts.ScriptTarget.Latest, true);
    const hits: string[] = [];
    const visit = (node: ts.Node): void => {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateTail(node)) && /\/(pay|finalize)\b|auto_advance/.test(node.text)) hits.push(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(hits).toEqual(["/pay", "auto_advance"]);
  });
});

// Checkout and the signed webhook (ADR-0031) are pinned in
// stripe-checkout.test.ts and stripe-webhook.test.ts.
describe("checkout refuses a tier that is not for sale", () => {
  it("a tier off the ladder is refused before any request, and onEvent registers without throwing", async () => {
    const { billing, requests } = harness(() => json({}));
    await expect(billing.createCheckoutSession({ tenantSlug: "woodward-plumbing", tier: "enterprise" as "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "invalid_request");
    expect(() => billing.onEvent(() => {})).not.toThrow();
    expect(requests).toEqual([]);
  });
});
