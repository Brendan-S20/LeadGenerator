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

/** A Stripe that answers the reads and hands every mutation to `mutate`. */
function world(mutate: Handler, reads: { session?: unknown; invoices?: unknown[]; subscription?: unknown } = {}): Handler {
  return (req, n) => {
    if (req.method === "GET" && req.path === `/v1/checkout/sessions/${SESSION}`) return json(reads.session ?? session());
    if (req.method === "GET" && req.path === "/v1/invoices") return json({ object: "list", data: reads.invoices ?? [], has_more: false });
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
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET /v1/checkout/sessions/${SESSION}`, `GET /v1/subscriptions/${SUB}`, `POST /v1/subscriptions/${SUB}`]);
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

describe("checkout and webhooks stay unimplemented", () => {
  it("createCheckoutSession and onEvent throw not_configured and make no request", async () => {
    const { billing, requests } = harness(() => json({}));
    await expect(billing.createCheckoutSession({ tenantSlug: "x", tier: "growth" })).rejects.toSatisfy((err: unknown) => isBillingError(err) && err.kind === "not_configured");
    expect(() => billing.onEvent(() => {})).toThrow();
    expect(requests).toEqual([]);
  });
});
