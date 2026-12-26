/**
 * A scripted Stripe for the store add-on's tests: one subscription, saved
 * answers per Idempotency-Key (replayed as Stripe replays them) and the ways a
 * change can fail. Nothing leaves the process.
 */

export const ADDON = "price_1TESTshopaddon79";
export const PRICES = { foundation: "price_1TESTfoundation149", growth: "price_1TESTgrowth299", command: "price_1TESTcommand549" } as const;
export const SESSION = "cs_test_addon1session";
export const SUB = "sub_1TESTaddon";
export const ENV = {
  STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789",
  STRIPE_PRICE_FOUNDATION: PRICES.foundation,
  STRIPE_PRICE_GROWTH: PRICES.growth,
  STRIPE_PRICE_COMMAND: PRICES.command,
  STRIPE_PRICE_SHOP_ADDON: ADDON,
  BILLING_TEST_TIERS_OPEN: "true",
  SHOP_ENABLED: "true",
};

/** How the change (the POST to the subscription) goes wrong, on every attempt. */
export type Fault =
  | "none"
  | "declined" // 402, nothing applied
  | "refused" // 400, nothing applied
  | "dropped" // connection lost, nothing applied
  | "lost" // applied and charged, the answer never arrives
  | "lost500" // applied, answered 500
  | "garbled" // applied, unreadable answer
  | "unapplied500";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const refusal = (status: number) => json({ error: { type: status === 402 ? "card_error" : "invalid_request_error", code: status === 402 ? "card_declined" : "parameter_invalid" } }, status);

export function scriptedStripe(start: readonly string[] = [PRICES.growth]) {
  let items = start.map((price, i) => ({ id: price === ADDON ? "si_shop" : `si_plan${i}`, price: { id: price } }));
  let added = 0;
  const saved = new Map<string, { status: number; body: unknown; params: string }>();
  let busy: string | null = null;
  const metadata: Record<string, string> = {};
  const credited = new Map<string, { id: string; params: string }>();
  const script = {
    status: "active",
    /** The customer balance transactions, newest first as Stripe lists them. */
    balance: [] as { id: string; amount: number; currency: string; metadata: Record<string, string> }[],
    /** How adding the credit goes wrong, on every attempt. `lost`: added, the answer never arrives. */
    creditFault: "none" as "none" | "dropped" | "lost" | "unapplied500",
    /** Clearing the owed-credit marker fails. */
    clearFails: false,
    /** Stripe forgets saved answers after a day. */
    forgetKeys: () => {
      saved.clear();
      credited.clear();
    },
    metadata: () => ({ ...metadata }),
    fault: "none" as Fault,
    /** Reads of the subscription fail once a change has been sent. */
    readFailsAfterWrite: false,
    /** Runs after a change applies and before its answer: another tab's change. */
    between: null as null | (() => void),
    setItems: (prices: readonly string[]) => {
      items = prices.map((price, i) => ({ id: price === ADDON ? `si_shop${++added}` : `si_plan${i}`, price: { id: price } }));
    },
    /** Reads before the change fail. */
    readFails: false,
    preview: null as null | Record<string, unknown>,
    writes: [] as URLSearchParams[],
    requests: [] as string[],
    /** While set, a change waits on it: until then it holds Stripe's lock and its invoice is open. */
    hold: null as null | Promise<void>,
    items: () => items.map((i) => i.price.id),
    fetch: undefined as unknown as typeof fetch,
  };
  const sub = () => ({ id: SUB, livemode: false, status: script.status, cancel_at_period_end: false, customer: "cus_PRIVATE", metadata: { ...metadata }, items: { data: items, has_more: false } });

  script.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    script.requests.push(`${method} ${url.pathname}`);
    if (url.pathname === `/v1/checkout/sessions/${SESSION}`) {
      if (script.readFails) throw new TypeError("fetch failed");
      return json({ id: SESSION, livemode: false, subscription: sub(), customer: "cus_PRIVATE" });
    }
    // The webhook finds the subscription's tenant by its checkout session.
    if (url.pathname === "/v1/checkout/sessions" && method === "GET") {
      return json({ object: "list", data: [{ id: SESSION, livemode: false, client_reference_id: "alpha-roofing" }], has_more: false });
    }
    if (url.pathname === `/v1/prices/${ADDON}`) {
      return json({ id: ADDON, object: "price", active: true, livemode: false, currency: "usd", type: "recurring", unit_amount: 7900, recurring: { interval: "month", interval_count: 1 } });
    }
    if (url.pathname === "/v1/invoices/create_preview") {
      const removing = String(init?.body).includes("deleted");
      const amount = removing ? -4100 : 4100;
      return json(
        script.preview ?? {
          livemode: false,
          currency: "usd",
          total: amount,
          amount_due: removing ? 0 : 3000,
          starting_balance: 0,
          lines: { data: [{ amount, parent: { subscription_item_details: { proration: true } } }], has_more: false },
        },
      );
    }
    if (url.pathname === "/v1/customers/cus_PRIVATE/balance_transactions") {
      if (method === "GET") return json({ object: "list", data: script.balance, has_more: false });
      const body = new URLSearchParams(String(init!.body));
      const key = (init!.headers as Record<string, string>)["Idempotency-Key"] ?? "";
      if (script.creditFault === "dropped") throw new TypeError("fetch failed");
      if (script.creditFault === "unapplied500") return json({ error: { type: "api_error" } }, 500);
      let done = credited.get(key);
      if (done !== undefined && done.params !== String(body)) return json({ error: { type: "idempotency_error" } }, 400);
      if (done === undefined) {
        done = { id: `cbtxn_${script.balance.length + 1}`, params: String(body) };
        credited.set(key, done);
        const tags = Object.fromEntries([...body].filter(([name]) => name.startsWith("metadata[")).map(([name, value]) => [name.slice(9, -1), value]));
        script.balance.unshift({ id: done.id, amount: Number(body.get("amount")), currency: body.get("currency")!, metadata: tags });
      }
      if (script.creditFault === "lost") throw new TypeError("fetch failed");
      return json({ id: done.id });
    }
    if (url.pathname === "/v1/invoices" || url.pathname === "/v1/invoiceitems") {
      const open = busy !== null && url.pathname === "/v1/invoices" && url.searchParams.get("status") === "open";
      return json({ object: "list", data: open ? [{ id: "in_moving", object: "invoice", status: "open" }] : [], has_more: false });
    }
    if (url.pathname === `/v1/subscriptions/${SUB}` && method === "GET") {
      if (script.readFailsAfterWrite && script.writes.length > 0) throw new TypeError("fetch failed");
      return json(sub());
    }
    if (url.pathname === `/v1/subscriptions/${SUB}` && method === "POST") {
      const body = new URLSearchParams(String(init!.body));
      const key = (init!.headers as Record<string, string>)["Idempotency-Key"] ?? "";
      const tags = [...body].filter(([name]) => name.startsWith("metadata[")).map(([name, value]) => [name.slice(9, -1), value] as const);
      // A metadata-only write is the marker being cleared, not an add-on change.
      if (tags.length > 0 && [...body].every(([name]) => name.startsWith("metadata[") || (name === "proration_behavior" && !body.has("items[0][id]")))) {
        // As Stripe would add a proration to a canceled subscription written without this.
        if (body.get("proration_behavior") !== "none") throw new Error("a metadata write must not prorate");
        if (script.clearFails) return json({ error: { type: "api_error" } }, 500);
        for (const [name, value] of tags) {
          if (value === "") delete metadata[name];
          else metadata[name] = value;
        }
        return json(sub());
      }
      script.writes.push(body);
      if (script.hold !== null) {
        // As Stripe answers a second request while the first is still charging.
        if (busy !== null) return json({ error: { type: "invalid_request_error", code: busy === key ? "idempotency_key_in_use" : "lock_timeout" } }, busy === key ? 409 : 429);
        busy = key;
        await script.hold;
        busy = null;
      }
      const { fault } = script;
      if (fault === "dropped") throw new TypeError("fetch failed");
      if (fault === "unapplied500") return json({ error: { type: "api_error" } }, 500);
      let answer = saved.get(key);
      // As Stripe refuses a key sent again with other parameters.
      if (answer !== undefined && answer.params !== String(body)) return json({ error: { type: "idempotency_error" } }, 400);
      const replayed = answer !== undefined;
      if (answer === undefined) {
        const id = body.get("items[0][id]");
        if (fault === "declined") answer = { status: 402, body: null, params: String(body) };
        else if (fault === "refused" || (id !== null && !items.some((i) => i.id === id))) answer = { status: 400, body: null, params: String(body) };
        else {
          const price = body.get("items[0][price]");
          if (body.get("items[0][deleted]") === "true") items = items.filter((i) => i.id !== id);
          else if (id) items = items.map((i) => (i.id === id ? { id, price: { id: price! } } : i));
          else items = [...items, { id: `si_new${++added}`, price: { id: price! } }];
          for (const [name, value] of tags) metadata[name] = value;
          answer = { status: 200, body: sub(), params: String(body) };
        }
        saved.set(key, answer);
      }
      if (!replayed && answer.status === 200) script.between?.();
      if (fault === "lost") throw new TypeError("fetch failed");
      if (fault === "lost500") return json({ error: { type: "api_error" } }, 500);
      if (fault === "garbled") return new Response("<html>", { status: 200 });
      if (answer.status !== 200) {
        const res = refusal(answer.status);
        if (replayed) res.headers.set("idempotent-replayed", "true");
        return res;
      }
      return json(answer.body, 200, replayed ? { "idempotent-replayed": "true" } : {});
    }
    throw new Error(`unexpected request ${method} ${url.pathname}`);
  }) as typeof fetch;
  return script;
}
