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
 * A cancelled subscription has no next invoice, so its lines go on one
 * one-off invoice that is created as a draft and left there (ADR-0025):
 *
 *   GET  /v1/invoices?customer&status=draft   the draft already made, if any
 *   POST /v1/invoices                         customer, pending items excluded,
 *                                             metadata[final_usage_for]
 *   POST /v1/invoices/{id}/add_lines          usage items still pending
 *   POST /v1/invoiceitems                     invoice={id}, for lines not there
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
  /**
   * Puts the lines that are on no invoice yet on one draft invoice for a
   * cancelled subscription, and answers how many it put there. Never
   * finalizes, so nothing is charged until a person does.
   */
  draftFinalInvoice(sessionId: string, lines: readonly UsageLine[]): Promise<number>;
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
const Items = z.object({
  data: z.array(z.object({ id: z.string(), invoice: z.union([z.string(), z.object({ id: z.string() })]).nullable().optional(), metadata: z.record(z.string(), z.string()).nullable().optional() })),
  has_more: z.boolean(),
});
const Item = z.object({ id: z.string().regex(/^ii_[A-Za-z0-9_]+$/), livemode: z.literal(false) });

const Draft = z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]+$/), livemode: z.literal(false), status: z.literal("draft"), auto_advance: z.literal(false) });
const Drafts = z.object({ data: z.array(z.object({ id: z.string(), metadata: z.record(z.string(), z.string()).nullable().optional() })), has_more: z.boolean() });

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

  /** The ledger rows the customer already has an item for. `pending` is the item's id while it is on no invoice. */
  async function billedRows(customer: string): Promise<Map<string, { readonly pending: string | null }>> {
    const found = new Map<string, { readonly pending: string | null }>();
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ customer, limit: "100", ...(after ? { starting_after: after } : {}) });
      const list = await call("GET", "/v1/invoiceitems", Items, params);
      for (const item of list.data) {
        const row = item.metadata?.ledger_row_id;
        if (row) found.set(row, { pending: item.invoice ? null : item.id });
      }
      after = list.data.at(-1)?.id;
      if (!list.has_more || !after) return found;
    }
    throw new UsageInvoiceError("Too many invoice items to check for repeats. Nothing was added.");
  }

  /** The sandbox checks, then who the session's customer and subscription are. */
  async function billingTarget(sessionId: string): Promise<{ customer: string; subscription: string }> {
    if (!/^cs_test_[A-Za-z0-9]+$/.test(sessionId)) throw new UsageInvoiceError("Not a test-mode checkout session. No request was made.");
    if (!accountChecked) {
      const account = await call("GET", "/v1/account", Account);
      if (account.id !== STRIPE_SANDBOX_ACCOUNT_ID) throw new UsageInvoiceError("The Stripe key is not the CustomerReady sandbox's. Nothing was added.");
      accountChecked = true;
    }
    const session = await call("GET", `/v1/checkout/sessions/${sessionId}`, Session);
    return { customer: idOf(session.customer), subscription: idOf(session.subscription) };
  }

  async function createItem(customer: string, target: { subscription: string } | { invoice: string }, line: UsageLine, idempotencyKey: string): Promise<void> {
    const params = new URLSearchParams({
      customer,
      ...target,
      amount: String(line.amountCents),
      currency: "usd",
      description: line.lineItem,
      "metadata[ledger_row_id]": line.id,
    });
    await call("POST", "/v1/invoiceitems", Item, params, idempotencyKey);
  }

  /** The draft this subscription's final usage already sits on, or a new empty one. */
  async function finalDraft(customer: string, subscription: string, firstRow: string): Promise<string> {
    const list = await call("GET", "/v1/invoices", Drafts, new URLSearchParams({ customer, status: "draft", limit: "100" }));
    const made = list.data.find((invoice) => invoice.metadata?.final_usage_for === subscription);
    if (made) return made.id;
    if (list.has_more) throw new UsageInvoiceError("Too many draft invoices to look for this one. Nothing was added.");
    const params = new URLSearchParams({ customer, pending_invoice_items_behavior: "exclude", "metadata[final_usage_for]": subscription });
    return (await call("POST", "/v1/invoices", Draft, params, `usage-final-${subscription}-${firstRow}`)).id;
  }

  return {
    async addLines(sessionId, lines) {
      if (lines.length === 0) return 0;
      const { customer, subscription } = await billingTarget(sessionId);
      const done = await billedRows(customer);
      let added = 0;
      for (const line of lines) {
        if (done.has(line.id)) continue;
        await createItem(customer, { subscription }, line, `usage-ledger-${line.id}`);
        added += 1;
      }
      return added;
    },

    async draftFinalInvoice(sessionId, lines) {
      if (lines.length === 0) return 0;
      const { customer, subscription } = await billingTarget(sessionId);
      const done = await billedRows(customer);
      // Not on any invoice: never made, or made for a next invoice that will not come.
      const unbilled = lines.filter((line) => done.get(line.id)?.pending !== null);
      const first = unbilled[0];
      if (!first) return 0;
      const invoice = await finalDraft(customer, subscription, first.id);
      for (const line of unbilled) {
        const pending = done.get(line.id)?.pending;
        if (pending) {
          const params = new URLSearchParams({ "lines[0][invoice_item]": pending });
          await call("POST", `/v1/invoices/${invoice}/add_lines`, Draft, params, `usage-final-add-${pending}`);
        } else await createItem(customer, { invoice }, line, `usage-final-item-${line.id}`);
      }
      return unbilled.length;
    },
  };
}
