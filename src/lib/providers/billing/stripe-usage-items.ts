/**
 * Issue #12: the usage ledger's lines as Stripe invoice items, in the
 * CustomerReady sandbox only. There is no live path: a live key is refused
 * before any request, the key's account must be the sandbox's, and an answer
 * in live mode stops the run.
 *
 *   GET  /v1/account
 *   GET  /v1/checkout/sessions/{id}        the customer and subscription
 *   GET  /v1/invoiceitems?customer&limit   what is already there
 *   POST /v1/invoiceitems                  customer, subscription, amount,
 *                                          currency=usd, description,
 *                                          metadata[ledger_row_id]
 *
 * Each ledger row becomes one item, once: the items already there are read
 * first, and the POST carries the row id as its idempotency key. The item is
 * pending on the subscription, so it goes on the next subscription invoice.
 * Not yet exercised against the service. The key is never put in an error.
 */

import { z } from "zod";
import { STRIPE_API_VERSION } from "./stripe";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "./stripe-test-setup";

export interface UsageLine {
  /** The ledger row's id. */
  readonly id: string;
  /** The approved customer-facing line item name, used as is. */
  readonly lineItem: string;
  readonly amountCents: number;
}

export interface UsageInvoicer {
  /** Adds the lines the customer behind this checkout session does not have yet. Answers how many it added; throws on any doubt. */
  addLines(sessionId: string, lines: readonly UsageLine[]): Promise<number>;
}

export class UsageInvoiceError extends Error {
  readonly name = "UsageInvoiceError";
}

/** More pages of existing items than this and nothing is added: an item missed would bill twice. */
const MAX_PAGES = 20;

const Account = z.object({ id: z.string() });
const Ref = z.union([z.string(), z.object({ id: z.string() })]);
const Session = z.object({ livemode: z.literal(false), customer: Ref, subscription: Ref });
const Items = z.object({ data: z.array(z.object({ id: z.string(), metadata: z.record(z.string(), z.string()).nullable().optional() })), has_more: z.boolean() });
const Item = z.object({ id: z.string().regex(/^ii_[A-Za-z0-9_]+$/), livemode: z.literal(false) });

const idOf = (ref: z.infer<typeof Ref>) => (typeof ref === "string" ? ref : ref.id);

export function stripeSandboxUsageInvoicer(options: { readonly secretKey: string | undefined; readonly fetchImpl?: typeof fetch }): UsageInvoicer {
  let accountChecked = false;

  async function call<T>(method: "GET" | "POST", path: string, shape: z.ZodType<T>, params?: URLSearchParams, idempotencyKey?: string): Promise<T> {
    const key = options.secretKey?.trim() ?? "";
    if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key)) throw new UsageInvoiceError("Usage is billed with a Stripe test-mode key only. No request was made.");
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_API_VERSION };
    if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const query = method === "GET" && params ? `?${params.toString()}` : "";
    const res = await (options.fetchImpl ?? fetch)(`https://api.stripe.com${path}${query}`, { method, headers, ...(method === "POST" ? { body: params?.toString() } : {}), cache: "no-store" });
    if (!res.ok) throw new UsageInvoiceError(`Stripe answered ${res.status} to ${method} ${path}.`);
    const parsed = shape.safeParse(await res.json());
    if (!parsed.success) throw new UsageInvoiceError(`Stripe's answer to ${method} ${path} was not the shape expected, or was in live mode.`);
    return parsed.data;
  }

  async function billedRows(customer: string): Promise<Set<string>> {
    const found = new Set<string>();
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ customer, limit: "100", ...(after ? { starting_after: after } : {}) });
      const list = await call("GET", "/v1/invoiceitems", Items, params);
      for (const item of list.data) {
        const row = item.metadata?.ledger_row_id;
        if (row) found.add(row);
      }
      after = list.data.at(-1)?.id;
      if (!list.has_more || !after) return found;
    }
    throw new UsageInvoiceError("Too many invoice items to check for repeats. Nothing was added.");
  }

  return {
    async addLines(sessionId, lines) {
      if (!/^cs_test_[A-Za-z0-9]+$/.test(sessionId)) throw new UsageInvoiceError("Not a test-mode checkout session. No request was made.");
      if (lines.length === 0) return 0;
      if (!accountChecked) {
        const account = await call("GET", "/v1/account", Account);
        if (account.id !== STRIPE_SANDBOX_ACCOUNT_ID) throw new UsageInvoiceError("The Stripe key is not the CustomerReady sandbox's. Nothing was added.");
        accountChecked = true;
      }
      const session = await call("GET", `/v1/checkout/sessions/${sessionId}`, Session);
      const customer = idOf(session.customer);
      const done = await billedRows(customer);
      let added = 0;
      for (const line of lines) {
        if (done.has(line.id)) continue;
        const params = new URLSearchParams({
          customer,
          subscription: idOf(session.subscription),
          amount: String(line.amountCents),
          currency: "usd",
          description: line.lineItem,
          "metadata[ledger_row_id]": line.id,
        });
        await call("POST", "/v1/invoiceitems", Item, params, `usage-ledger-${line.id}`);
        added += 1;
      }
      return added;
    },
  };
}
