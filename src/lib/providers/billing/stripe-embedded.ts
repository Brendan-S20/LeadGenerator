/**
 * Embedded billing, the Stripe half (ADR-0067). Raw fetch like `stripe.ts`,
 * the same pinned `Stripe-Version`, test mode only. Each call that touches a
 * subscription starts from the owner's checkout session id (the record's own,
 * never the browser's), re-reads it, and refuses unless the session is a test
 * session whose `client_reference_id` is the signed-in slug.
 *
 * Nothing here writes plan state: the webhook stays the source of truth. No
 * request is posted to `/pay` or `/finalize` and `auto_advance` is never set
 * (ADR-0025): a payment that needs the owner is confirmed in their browser
 * with a client secret this module hands back.
 *
 *   gate        GET  /v1/account                      id must be the sandbox's
 *   open        POST /v1/checkout/sessions            ui_mode=elements
 *   read        GET  /v1/checkout/sessions/:cs        client_secret of an open session
 *   undo        POST /v1/subscriptions/:sub           cancel_at_period_end=false
 *   card        POST /v1/setup_intents ; GET it ; POST /v1/subscriptions/:sub default_payment_method
 *   past due    GET  /v1/invoices?status=open ; GET /v1/invoices/:in?expand[]=confirmation_secret
 *   3DS         GET  /v1/subscriptions/:sub?expand[]=latest_invoice.confirmation_secret ; GET /v1/payment_intents/:pi
 *
 * Keys, client secrets and ids are never logged or put in an error message.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { BillingError, isRetryable, type BillingErrorKind } from "./errors";
import { gatedSecretKey, tierSaleOf, type BillingEnv } from "./lifecycle";
import { checkoutIdempotencyKey, STRIPE_API_VERSION, TERMS_EMBEDDED_METADATA } from "./stripe";
import { STRIPE_PRICE_ENV } from "./stripe-invoice";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "./stripe-test-setup";
import { tierSellable, type TierId } from "./tiers";

const API = "https://api.stripe.com";
export const CANCEL_STAMP_KEY = "cr_cancel";
export const CANCEL_STAMP_OWNER = "owner";
const SETUP_WINDOW_S = 10 * 60;
/**
 * PaymentIntent states in which the money is moving or has moved: no second secret is handed out (#643).
 * `requires_action` is not one: nothing is charged until the owner finishes the bank check, and a renewal
 * that needs that check sits in it before the owner has pressed anything.
 */
const PAYMENT_IN_FLIGHT: ReadonlySet<string> = new Set(["processing", "succeeded", "requires_capture"]);

export interface EmbeddedStripeOptions {
  readonly env?: BillingEnv;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
}

const Ref = (re: RegExp) => z.union([z.string().regex(re), z.object({ id: z.string().regex(re) })]);
const idOf = (v: string | { id: string }): string => (typeof v === "string" ? v : v.id);
const CUS = /^cus_[A-Za-z0-9_]+$/;
const Unix = z.number().int().nonnegative();
const Meta = z.record(z.string(), z.string()).nullable().optional();

const CardBody = z.object({ brand: z.string(), last4: z.string(), exp_month: z.number().int(), exp_year: z.number().int() });
const PmBody = z.object({ id: z.string().regex(/^pm_[A-Za-z0-9_]+$/), card: CardBody.nullable().optional() });
const InvoiceRef = z.union([
  z.string().regex(/^in_[A-Za-z0-9_]+$/),
  z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]+$/), confirmation_secret: z.object({ client_secret: z.string() }).nullable().optional() }),
]);
const SubBody = z.object({
  id: z.string().regex(/^sub_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  status: z.string(),
  customer: Ref(CUS),
  cancel_at_period_end: z.boolean(),
  cancel_at: Unix.nullable().optional(),
  metadata: Meta,
  default_payment_method: z.union([z.string(), PmBody]).nullable().optional(),
  pending_update: z.object({ subscription_items: z.array(z.object({ price: Ref(/^price_[A-Za-z0-9_]+$/).nullable().optional() })).optional() }).passthrough().nullable().optional(),
  latest_invoice: InvoiceRef.nullable().optional(),
  items: z.object({ data: z.array(z.object({ id: z.string().optional(), current_period_end: Unix.optional(), price: Ref(/^price_[A-Za-z0-9_]+$/).nullable().optional() })) }).optional(),
});
export type EmbeddedSub = z.infer<typeof SubBody>;
const SessionBody = z.object({
  id: z.string().regex(/^cs_test_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  status: z.enum(["open", "complete", "expired"]),
  ui_mode: z.string().nullable().optional(),
  client_secret: z.string().nullable().optional(),
  client_reference_id: z.string().nullable().optional(),
  subscription: z.union([z.string().regex(/^sub_[A-Za-z0-9_]+$/), SubBody]).nullable().optional(),
});
const CreatedBody = z.object({ id: z.string().regex(/^cs_test_[A-Za-z0-9_]+$/), livemode: z.boolean(), ui_mode: z.string().nullable().optional(), client_secret: z.string().min(1), client_reference_id: z.string().nullable().optional() });
const SetupBody = z.object({
  id: z.string().regex(/^seti_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  status: z.string(),
  customer: Ref(CUS).nullable().optional(),
  payment_method: z.union([z.string().regex(/^pm_[A-Za-z0-9_]+$/), z.object({ id: z.string().regex(/^pm_[A-Za-z0-9_]+$/) })]).nullable().optional(),
  usage: z.string().nullable().optional(),
  metadata: Meta,
  client_secret: z.string().nullable().optional(),
});
const InvoiceList = z.object({ data: z.array(z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]+$/), amount_due: z.number().int(), currency: z.string() })), has_more: z.boolean().optional() });
const InvoiceBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  status: z.string().nullable().optional(),
  amount_due: z.number().int(),
  customer: Ref(CUS).nullable().optional(),
  confirmation_secret: z.object({ client_secret: z.string() }).nullable().optional(),
  parent: z.object({ subscription_details: z.object({ subscription: Ref(/^sub_[A-Za-z0-9_]+$/).nullable().optional() }).nullable().optional() }).nullable().optional(),
});
const PaymentIntentBody = z.object({ id: z.string(), livemode: z.boolean(), status: z.string() });
const AccountBody = z.object({ id: z.string() });
const CustomerBody = z.object({ id: z.string(), invoice_settings: z.object({ default_payment_method: z.union([z.string(), PmBody]).nullable().optional() }).nullable().optional() });

export type OwnerSub = { readonly sessionId: string; readonly sub: EmbeddedSub; readonly customer: string };

/** A refusal the service maps to a contract refusal. */
export class EmbeddedRefusal extends Error {
  constructor(readonly code: "not_ours" | "ended" | "not_past_due" | "no_open_invoice" | "payment_pending" | "setup_mismatch" | "declined" | "unavailable") {
    super(`embedded billing refused: ${code}`);
    this.name = "EmbeddedRefusal";
  }
}

const verifiedAccounts = new Set<string>();

export function embeddedStripe(options: EmbeddedStripeOptions = {}) {
  const doFetch = options.fetchImpl ?? fetch;
  const env = (): BillingEnv => options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? 10_000;

  /** A test-mode secret key (sk_test_) of the sandbox account, or a refusal. Checked once per key per process, before the first call. */
  async function key(): Promise<string> {
    const { key: k, mode } = gatedSecretKey(env());
    if (mode !== "test" || !/^sk_test_/.test(k)) throw new BillingError("not_configured", "Embedded billing runs on a test-mode secret key only.");
    const fp = createHash("sha256").update(k).digest("hex");
    if (!verifiedAccounts.has(fp)) {
      const account = await send(k, "GET", "/v1/account", undefined, AccountBody);
      if (account.id !== STRIPE_SANDBOX_ACCOUNT_ID) throw new BillingError("not_configured", "The Stripe key is not the CustomerReady sandbox account's. Nothing was called.");
      verifiedAccounts.add(fp);
    }
    return k;
  }

  async function send<T>(k: string, method: "GET" | "POST", path: string, params: URLSearchParams | undefined, parse: z.ZodType<T>, idem?: string): Promise<T> {
    const query = method === "GET" && params && [...params].length > 0 ? `?${params.toString()}` : "";
    for (let attempt = 1; ; attempt += 1) {
      let error: BillingError;
      try {
        const headers: Record<string, string> = { Authorization: `Bearer ${k}`, "Stripe-Version": STRIPE_API_VERSION };
        if (method === "POST") {
          headers["Content-Type"] = "application/x-www-form-urlencoded";
          if (idem) headers["Idempotency-Key"] = idem;
        }
        const res = await doFetch(`${API}${path}${query}`, {
          method,
          headers,
          ...(method === "POST" ? { body: (params ?? new URLSearchParams()).toString() } : {}),
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          let code: string | undefined;
          try {
            const body = (await res.json()) as { error?: { code?: unknown } };
            if (typeof body.error?.code === "string" && /^[a-z_]{1,64}$/.test(body.error.code)) code = body.error.code;
          } catch {
            // not JSON: the status is enough
          }
          const kind: BillingErrorKind = res.status === 401 || res.status === 403 ? "unauthorized" : res.status === 404 ? "unknown_session" : res.status === 429 ? "rate_limited" : res.status === 409 || res.status >= 500 ? "upstream" : "invalid_request";
          error = Object.assign(new BillingError(kind, `Stripe ${method} ${path.split("/")[2] ?? ""} answered ${res.status}${code ? ` (${code})` : ""}.`, { status: res.status, attempts: attempt }), { stripeCode: code });
        } else {
          const parsed = parse.safeParse(await res.json().catch(() => undefined));
          if (parsed.success) return parsed.data;
          error = new BillingError("malformed_response", "Stripe returned a body that is not the shape asked for.", { status: res.status, attempts: attempt });
        }
      } catch (raw) {
        error = raw instanceof BillingError ? raw : new BillingError("transport", "Stripe could not be reached.", { attempts: attempt, cause: raw });
      }
      if (attempt >= 2 || !isRetryable(error) || (method === "POST" && !idem)) throw error;
    }
  }

  const stripeCodeOf = (e: unknown): string | undefined => (e as { stripeCode?: string } | null)?.stripeCode;
  const get = async <T>(path: string, parse: z.ZodType<T>, params?: URLSearchParams) => send(await key(), "GET", path, params, parse);
  const post = async <T>(path: string, params: URLSearchParams, parse: z.ZodType<T>, idem?: string) => send(await key(), "POST", path, params, parse, idem);
  const digest = (...parts: string[]) => createHash("sha256").update(parts.join("\n"), "utf8").digest("hex");

  /** The owner's session, re-read: a test session of this slug with a test subscription. Each `expand` path is its own `expand[]` entry. */
  async function ownerOf(sessionId: string, slug: string, expand: readonly string[] = []): Promise<OwnerSub> {
    if (!/^cs_test_[A-Za-z0-9_]+$/.test(sessionId)) throw new EmbeddedRefusal("not_ours");
    const session = await get(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, SessionBody, new URLSearchParams(["subscription", ...expand].map((path) => ["expand[]", path])));
    if (session.livemode || session.id !== sessionId || session.client_reference_id !== slug || !session.subscription) throw new EmbeddedRefusal("not_ours");
    const sub = typeof session.subscription === "string" ? await get(`/v1/subscriptions/${session.subscription}`, SubBody) : session.subscription;
    if (sub.livemode || (sub.metadata?.slug !== undefined && sub.metadata.slug !== slug)) throw new EmbeddedRefusal("not_ours");
    return { sessionId, sub, customer: idOf(sub.customer) };
  }

  const periodEnd = (sub: EmbeddedSub): Date | null => {
    if (typeof sub.cancel_at === "number") return new Date(sub.cancel_at * 1000);
    const ends = (sub.items?.data ?? []).map((i) => i.current_period_end).filter((v): v is number => typeof v === "number");
    return ends.length > 0 ? new Date(Math.max(...ends) * 1000) : null;
  };

  async function openInvoice(sub: EmbeddedSub): Promise<z.infer<typeof InvoiceList>["data"][number] | null> {
    const list = await get("/v1/invoices", InvoiceList, new URLSearchParams([["subscription", sub.id], ["status", "open"], ["limit", "2"]]));
    if (list.data.length > 1 || list.has_more) throw new EmbeddedRefusal("unavailable");
    return list.data[0] ?? null;
  }

  /** One invoice with its own payment secret, refused unless it is this subscription's and customer's. */
  async function ownInvoice(invoiceId: string, sub: EmbeddedSub, customer: string) {
    const invoice = await get(`/v1/invoices/${invoiceId}`, InvoiceBody, new URLSearchParams([["expand[]", "confirmation_secret"]]));
    const forSub = invoice.parent?.subscription_details?.subscription;
    if (invoice.livemode || !invoice.customer || idOf(invoice.customer) !== customer || (forSub && idOf(forSub) !== sub.id)) throw new EmbeddedRefusal("not_ours");
    return invoice;
  }

  /** Whether the payment behind this secret is already on its way, by Stripe's own PaymentIntent status. */
  async function paymentInFlight(secret: string): Promise<boolean> {
    const pi = /^(pi_[A-Za-z0-9]+)_secret_/.exec(secret)?.[1];
    if (!pi) return false;
    const intent = await get(`/v1/payment_intents/${pi}`, PaymentIntentBody);
    if (intent.livemode) throw new EmbeddedRefusal("not_ours");
    return PAYMENT_IN_FLIGHT.has(intent.status);
  }

  /**
   * For a plan our record still calls past due: whether Stripe already has the payment (#643). True when the
   * subscription is current again, the open invoice's payment is in flight, or the latest invoice is paid and
   * the subscription has not caught up.
   */
  async function paymentPending(sub: EmbeddedSub, customer: string, open: { readonly id: string } | null): Promise<boolean> {
    if (sub.status === "active") return true;
    if (sub.status !== "past_due") return false;
    const latest = sub.latest_invoice ? idOf(sub.latest_invoice) : null;
    const id = open?.id ?? latest;
    if (!id) return false;
    const invoice = await ownInvoice(id, sub, customer);
    if (invoice.status === "paid") return true;
    const secret = invoice.confirmation_secret?.client_secret;
    return invoice.status === "open" && secret ? paymentInFlight(secret) : false;
  }

  return {
    /** Opens an elements-mode subscription session for one tier. Same line, metadata and key shape as the hosted create, plus `ui_mode`. */
    async openSession(args: { slug: string; tier: TierId; email: string; dedupeScope: string; termsAccepted: boolean }): Promise<{ sessionId: string; clientSecret: string }> {
      const k = await key();
      const e = env();
      if (!tierSellable(args.tier, tierSaleOf(e, "test"))) throw new BillingError("invalid_request", "That tier cannot be bought today.", { code: "tier_not_for_sale" });
      const price = e[STRIPE_PRICE_ENV[args.tier]]?.trim() ?? "";
      if (!/^price_[A-Za-z0-9_]{1,200}$/.test(price)) throw new BillingError("not_configured", "The tier's Stripe Price is not set.");
      const params = new URLSearchParams([
        ["mode", "subscription"],
        ["ui_mode", "elements"],
        ["line_items[0][price]", price],
        ["line_items[0][quantity]", "1"],
        ["client_reference_id", args.slug],
        ["metadata[slug]", args.slug],
        ["metadata[tier]", args.tier],
        ["subscription_data[metadata][slug]", args.slug],
        ["subscription_data[metadata][tier]", args.tier],
        ["payment_method_types[0]", "card"],
        // The owner's own account email, so the page asks for none. No return_url: it is required only for
        // redirect payment methods, and this session is card only.
        ["customer_email", args.email],
      ]);
      if (args.termsAccepted) {
        params.append(`metadata[${TERMS_EMBEDDED_METADATA}]`, "accepted");
      }
      const idem = checkoutIdempotencyKey({ tenantSlug: args.slug, tier: args.tier, price, returnUrl: "", scope: `embedded:${args.dedupeScope}:${args.email}`, at: now() });
      const created = await send(k, "POST", "/v1/checkout/sessions", params, CreatedBody, idem);
      if (created.livemode || created.client_reference_id !== args.slug || created.ui_mode !== "elements") throw new BillingError("malformed_response", "Stripe opened a session that is not a test elements session for this tenant.");
      return { sessionId: created.id, clientSecret: created.client_secret };
    },

    /** The client secret of an open elements session, re-read. Null when it is no longer open or not an elements session of this slug. */
    async reopen(sessionId: string, slug: string): Promise<string | null> {
      if (!/^cs_test_[A-Za-z0-9_]+$/.test(sessionId)) return null;
      const s = await get(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, SessionBody);
      if (s.livemode || s.status !== "open" || s.ui_mode !== "elements" || s.client_reference_id !== slug || !s.client_secret) return null;
      return s.client_secret;
    },

    /** Ends an open elements session of this slug so it can no longer be paid. Throws when it is not one; a session paid meanwhile is refused by Stripe. */
    async expire(sessionId: string, slug: string): Promise<void> {
      if ((await this.reopen(sessionId, slug)) === null) throw new EmbeddedRefusal("unavailable");
      await post(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, new URLSearchParams(), SessionBody);
    },

    /**
     * Confirms the key is a test-mode key of the CustomerReady sandbox account (GET /v1/account, once per key per
     * process), or throws. Called before any read that does not go through this adapter, such as the hosted
     * provider's recent checkouts list.
     */
    async verifySandbox(): Promise<void> {
      await key();
    },

    /** Refuses unless the session is this slug's test session with a test subscription. Reads only. */
    async owns(sessionId: string, slug: string): Promise<void> {
      await ownerOf(sessionId, slug);
    },

    async read(sessionId: string, slug: string) {
      const { sub, customer } = await ownerOf(sessionId, slug, ["subscription.default_payment_method"]);
      let pm = typeof sub.default_payment_method === "object" && sub.default_payment_method ? sub.default_payment_method : null;
      if (!pm) {
        const c = await get(`/v1/customers/${customer}`, CustomerBody, new URLSearchParams([["expand[]", "invoice_settings.default_payment_method"]]));
        const d = c.invoice_settings?.default_payment_method;
        pm = d && typeof d === "object" ? d : null;
      }
      const invoice = sub.status === "past_due" ? await openInvoice(sub) : null;
      const charging = sub.status === "active" && !sub.cancel_at_period_end && typeof sub.cancel_at !== "number";
      const cancelScheduled = sub.status !== "canceled" && (sub.cancel_at_period_end || typeof sub.cancel_at === "number");
      return {
        status: sub.status,
        cancelAt: cancelScheduled ? periodEnd(sub) : null,
        undoable: sub.status !== "canceled" && sub.cancel_at_period_end && sub.metadata?.[CANCEL_STAMP_KEY] === CANCEL_STAMP_OWNER,
        nextChargeAt: charging ? periodEnd(sub) : null,
        card: pm?.card ? { brand: pm.card.brand, last4: pm.card.last4, expMonth: pm.card.exp_month, expYear: pm.card.exp_year } : null,
        amountDueCents: invoice ? invoice.amount_due : null,
        currency: invoice ? invoice.currency : "usd",
        paymentPending: await paymentPending(sub, customer, invoice),
      };
    },

    /**
     * Before the shared cancel: marks the coming cancel as the owner's, so undo may clear it. A cancel already
     * scheduled is left as it is, and the answer says whether it is the owner's. No Idempotency-Key here or on undo:
     * both set a value, and a derived key would make Stripe repeat an old answer on a second cancel or undo.
     */
    async stampCancel(sessionId: string, slug: string): Promise<boolean> {
      const { sub } = await ownerOf(sessionId, slug);
      const stamped = sub.metadata?.[CANCEL_STAMP_KEY] === CANCEL_STAMP_OWNER;
      if (sub.cancel_at_period_end || typeof sub.cancel_at === "number") return stamped && sub.cancel_at_period_end;
      if (sub.status === "canceled" || sub.status === "incomplete_expired") throw new EmbeddedRefusal("ended");
      if (!stamped) await post(`/v1/subscriptions/${sub.id}`, new URLSearchParams([[`metadata[${CANCEL_STAMP_KEY}]`, CANCEL_STAMP_OWNER]]), SubBody);
      return true;
    },

    async undoCancel(sessionId: string, slug: string): Promise<{ nextChargeAt: Date | null }> {
      const { sub } = await ownerOf(sessionId, slug);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") throw new EmbeddedRefusal("ended");
      const scheduled = sub.cancel_at_period_end || typeof sub.cancel_at === "number";
      if (!scheduled) return { nextChargeAt: sub.status === "active" ? periodEnd(sub) : null };
      // Only a cancel this app scheduled (the stamp) and only the period-end form is cleared; anything else is somebody else's.
      if (!sub.cancel_at_period_end || sub.metadata?.[CANCEL_STAMP_KEY] !== CANCEL_STAMP_OWNER) throw new EmbeddedRefusal("not_ours");
      const updated = await post(
        `/v1/subscriptions/${sub.id}`,
        new URLSearchParams([["cancel_at_period_end", "false"], [`metadata[${CANCEL_STAMP_KEY}]`, ""]]),
        SubBody,
      );
      if (updated.cancel_at_period_end || updated.status === "canceled") throw new BillingError("malformed_response", "Stripe did not confirm that the cancel was undone.");
      return { nextChargeAt: updated.status === "active" ? periodEnd(updated) : null };
    },

    /** A SetupIntent for this owner's customer. The same one is answered for ten minutes, so a double click opens one. */
    async startCardUpdate(sessionId: string, slug: string): Promise<string> {
      const { sub, customer } = await ownerOf(sessionId, slug);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") throw new EmbeddedRefusal("ended");
      const window = Math.floor(now().getTime() / 1000 / SETUP_WINDOW_S);
      // A card saved inside the window leaves its SetupIntent used up: the next one is keyed from it.
      let after = "";
      for (let tries = 0; tries < 5; tries += 1) {
        const made = await post(
          "/v1/setup_intents",
          new URLSearchParams([
            ["customer", customer],
            ["usage", "off_session"],
            ["payment_method_types[0]", "card"],
            ["metadata[purpose]", "card_update"],
            ["metadata[slug]", slug],
            ["metadata[subscription]", sub.id],
          ]),
          SetupBody,
          `cr_seti_${digest("seti.v1", sub.id, customer, String(window), after)}`,
        );
        // The create may be Stripe's saved answer, so its status is read fresh.
        const si = await get(`/v1/setup_intents/${made.id}`, SetupBody);
        if (si.livemode || !si.client_secret) throw new BillingError("malformed_response", "Stripe opened no usable card update.");
        if (si.status !== "succeeded" && si.status !== "canceled") return si.client_secret;
        after = si.id;
      }
      throw new EmbeddedRefusal("unavailable");
    },

    /** Re-reads the SetupIntent and refuses unless it is this owner's customer's, succeeded, and made for this purpose and subscription. */
    async finishCardUpdate(sessionId: string, slug: string, setupIntentId: string): Promise<{ settled: boolean }> {
      if (typeof setupIntentId !== "string" || !/^seti_[A-Za-z0-9_]{1,200}$/.test(setupIntentId)) throw new EmbeddedRefusal("setup_mismatch");
      const { sub, customer } = await ownerOf(sessionId, slug);
      if (sub.status === "canceled" || sub.status === "incomplete_expired") throw new EmbeddedRefusal("ended");
      const si = await get(`/v1/setup_intents/${setupIntentId}`, SetupBody);
      const pm = si.payment_method ? idOf(si.payment_method) : null;
      if (si.livemode || si.id !== setupIntentId || !si.customer || idOf(si.customer) !== customer || si.status !== "succeeded" || !pm || si.metadata?.purpose !== "card_update" || si.metadata?.slug !== slug || si.metadata?.subscription !== sub.id) {
        throw new EmbeddedRefusal("setup_mismatch");
      }
      const updated = await post(`/v1/subscriptions/${sub.id}`, new URLSearchParams([["default_payment_method", pm]]), SubBody, `cr_defpm_${digest("defpm.v1", sub.id, si.id)}`);
      const set = updated.default_payment_method;
      if ((typeof set === "string" ? set : set?.id) !== pm) throw new BillingError("malformed_response", "Stripe did not confirm the new default card.");
      const invoice = await openInvoice(updated);
      return { settled: invoice === null };
    },

    /**
     * The one open invoice's own payment secret, for the owner's browser to confirm. Never a server-side pay or
     * finalize (ADR-0025). Refused as `payment_pending` once Stripe already has the payment (#643).
     */
    async pastDueSecret(sessionId: string, slug: string): Promise<string> {
      const { sub, customer } = await ownerOf(sessionId, slug);
      if (sub.status === "active") throw new EmbeddedRefusal("payment_pending");
      if (sub.status !== "past_due") throw new EmbeddedRefusal("not_past_due");
      const open = await openInvoice(sub);
      if (!open) throw new EmbeddedRefusal((await paymentPending(sub, customer, null)) ? "payment_pending" : "no_open_invoice");
      if (open.amount_due <= 0) throw new EmbeddedRefusal("no_open_invoice");
      const invoice = await ownInvoice(open.id, sub, customer);
      if (invoice.status === "paid") throw new EmbeddedRefusal("payment_pending");
      if (invoice.status !== "open") throw new EmbeddedRefusal("not_ours");
      const secret = invoice.confirmation_secret?.client_secret;
      if (!secret) throw new EmbeddedRefusal("unavailable");
      if (await paymentInFlight(secret)) throw new EmbeddedRefusal("payment_pending");
      return secret;
    },

    /**
     * After a plan change the adapter refused as `payment_failed`: whether the change is waiting on the bank (3D Secure)
     * for this tier. Returns the invoice payment's client secret, or "declined" when the payment needs a different card,
     * or null when no change for this tier is waiting.
     */
    async pendingPlanStep(sessionId: string, slug: string, tier: TierId): Promise<{ secret: string } | "declined" | null> {
      const { sub } = await ownerOf(sessionId, slug, ["subscription.latest_invoice.confirmation_secret"]);
      const wanted = env()[STRIPE_PRICE_ENV[tier]]?.trim() ?? "";
      const waiting = (sub.pending_update?.subscription_items ?? []).some((i) => i.price && idOf(i.price) === wanted);
      if (!waiting) return null;
      const invoice = sub.latest_invoice;
      const secret = invoice && typeof invoice === "object" ? invoice.confirmation_secret?.client_secret : undefined;
      const pi = secret ? /^(pi_[A-Za-z0-9]+)_secret_/.exec(secret)?.[1] : undefined;
      if (!secret || !pi) return "declined";
      const intent = await get(`/v1/payment_intents/${pi}`, PaymentIntentBody);
      if (intent.livemode) throw new EmbeddedRefusal("not_ours");
      return intent.status === "requires_action" ? { secret } : "declined";
    },

    stripeCodeOf,
  };
}

export type EmbeddedStripe = ReturnType<typeof embeddedStripe>;
