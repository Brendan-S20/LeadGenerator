/**
 * The live billing adapter: Stripe, over its REST API with `fetch`.
 *
 * Two halves, in two states.
 *
 * CHECKOUT AND WEBHOOKS: NOT IMPLEMENTED. `createCheckoutSession` and
 * `onEvent` throw `not_configured`, as they have since sprint 2026-09-21-e: a
 * live charge needs a compliance pass on the checkout, receipt and
 * cancellation copy (the mandated fee-and-free-GBP disclosure,
 * docs/03-compliance.md) that has not happened. What they would need:
 *   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (`whsec_...`, verifying the
 *   `Stripe-Signature` header), and one recurring Price id per tier in
 *   `./tiers` (STRIPE_PRICE_FOUNDATION, _GROWTH, _COMMAND). A
 *   subscription-mode Checkout Session's `url` would be `redirectPath`.
 *   Webhook mapping (see `./events.ts`): `checkout.session.completed` to
 *   `checkout.completed`, `customer.subscription.deleted` to
 *   `subscription.canceled`, `invoice.payment_failed` to `payment.failed`.
 *
 * SUBSCRIPTION LIFECYCLE: IMPLEMENTED, GATED (`subscriptions`, console slice
 * 6, ADR-0022 decision 6d). Cancel, pause collection, resume collection, for
 * the subscription a Checkout Session started. Every call passes the gate in
 * `./lifecycle` first, at call time: no usable STRIPE_SECRET_KEY is
 * `not_configured`; a live-mode key (or a live-mode session id or object) is
 * `live_disabled` unless BILLING_LIVE_ENABLED is exactly `true`. Test-mode keys
 * are allowed. Unexercised against Stripe: no key has been used. The request
 * shapes below were verified against docs.stripe.com on 2026-09-27, not
 * memory, and the tests pin them against a scripted `fetch`; "verified against
 * the docs" is not "exercised against the service".
 *
 *   read    GET  /v1/checkout/sessions/:cs?expand[]=subscription
 *           (`subscription` is the id, or the object when expanded; `livemode`)
 *           GET  /v1/subscriptions/:sub   when the expand did not come back
 *   cancel immediately
 *           DELETE /v1/subscriptions/:sub?invoice_now=false&prorate=false
 *             (DELETE carries its parameters in the query string, as
 *             stripe-node sends them; both are Stripe's defaults, sent anyway
 *             so no default is hidden: no final invoice, no proration)
 *           GET  /v1/invoices?subscription=:sub&status=open&limit=100
 *           POST /v1/invoices/:in/void   for each, so none can be collected
 *   cancel at period end
 *           POST /v1/subscriptions/:sub  cancel_at_period_end=true
 *           effective at `cancel_at`, else the latest item `current_period_end`
 *           (the period end moved onto subscription items in the 2025 Basil
 *           release)
 *           GET  /v1/invoiceitems?customer=:cus&pending=true&limit=1 first
 *             (refuse `pending_charges` if any: Stripe collects pending items,
 *             prorations included, at the period end)
 *   pause   refuse `cancel_pending` when cancel_at_period_end or cancel_at is set
 *           GET  /v1/invoices?subscription=:sub&status=open&limit=1  (refuse if any)
 *           GET  /v1/invoices?subscription=:sub&status=draft&limit=1 (refuse if any)
 *           POST /v1/subscriptions/:sub  pause_collection[behavior]=void
 *                                        [&pause_collection[resumes_at]=<unix>]
 *   resume  POST /v1/subscriptions/:sub  pause_collection=   (empty unsets it)
 *   inspect the session read, then the open invoice, draft invoice and pending
 *           invoice item reads above, each limit=1. Reads only.
 *
 * Invoice items have no subscription filter (docs.stripe.com/api/invoiceitems/list,
 * read 2026-09-27: `customer`, `invoice`, `pending`, `created`, paging), and a
 * customer's pending items ride on that customer's next invoice, so the
 * pending read is by the subscription's customer. One customer per Checkout
 * subscription here, so that is this plan's next invoice. The customer id is
 * an opaque identifier; it is never logged.
 *
 * No code here posts `/pay` or `/finalize` or sends `auto_advance=true`
 * (ADR-0025): a scan in stripe.test.ts fails if one appears.
 *
 * Every request: `Authorization: Bearer <key>`, a pinned `Stripe-Version`
 * (`STRIPE_API_VERSION`) so the response shapes parsed here cannot drift with
 * the account default, `cache: "no-store"`, and a per-attempt deadline.
 * Every POST carries an `Idempotency-Key`, one per logical call and reused on
 * its retries (Stripe ignores the key on GET and DELETE, which are idempotent
 * by definition). 429, 409 (a concurrent request on the same idempotency
 * key), 5xx, timeouts and transport faults are retried with full jitter; a
 * `Stripe-Should-Retry: false` header stops the retry. A DELETE whose answer
 * was lost is reconciled by reading the subscription before trying again.
 *
 * Logging and errors carry the op, the attempt, our timing, the HTTP status,
 * Stripe's error `code` (an identifier) and the checkout session id (ours, and
 * opaque), never the key, never a response body, never Stripe's error message,
 * and never a customer's name, email or card.
 */

import { z } from "zod";
import type { BillingProvider } from "../types";
import { BillingError, isRetryable, type BillingErrorKind, type BillingRefusalCode } from "./errors";
import {
  assertCancelTiming,
  assertResumesAt,
  assertSessionId,
  gatedSecretKey,
  liveBillingEnabled,
  liveDisabled,
  SUBSCRIPTION_STATUSES,
  type BillingEnv,
  type SubscriptionCancelResult,
  type SubscriptionControls,
  type SubscriptionInspection,
  type SubscriptionPauseResult,
  type SubscriptionResumeResult,
  type SubscriptionStatus,
} from "./lifecycle";
import { defaultBillingLogger, type BillingLogger, type BillingLogRecord } from "./log";

/** The API version every request pins. Stripe's current version on 2026-09-27 (docs.stripe.com/api/versioning). */
export const STRIPE_API_VERSION = "2026-08-26.dahlia";

const STRIPE_API = "https://api.stripe.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const MAX_ATTEMPTS_CEILING = 5;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 4_000;
/** Invoices voided per cancel, at most. A monthly plan with more open invoices than this is a case for a person. */
const VOID_LIMIT = 100;

export interface StripeBillingOptions {
  /** Overrides STRIPE_SECRET_KEY. Still passes the gate. */
  secretKey?: string;
  webhookSecret?: string;
  /** Where STRIPE_SECRET_KEY and BILLING_LIVE_ENABLED are read, at call time. Defaults to `process.env`. */
  env?: BillingEnv;
  fetchImpl?: typeof fetch;
  /** Per-attempt deadline. Defaults to 10 s. */
  timeoutMs?: number;
  /** Total attempts per request, 1 to 5. Defaults to 3. */
  maxAttempts?: number;
  logger?: BillingLogger;
  /** Injected so a retry test runs without real waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Returns [0, 1). Injected so jitter is deterministic in tests. */
  random?: () => number;
  /** Injected so a test can pin the Idempotency-Key. */
  idempotencyKey?: () => string;
  now?: () => Date;
}

/** The Stripe adapter's own type: `subscriptions` is always present here, with its read. */
export interface StripeBillingProvider extends BillingProvider {
  readonly subscriptions: SubscriptionControls;
}

const NOT_IMPLEMENTED =
  "Stripe checkout and webhooks are not implemented (ADR-0005, 2026-09-21-e). See the module comment " +
  "in src/lib/providers/billing/stripe.ts for what they need before a line of live HTTP is written.";

// ------------------------------------------------------------ response shapes

const Unix = z.number().int().nonnegative();

/** Only what the lifecycle reads. Zod strips the rest, so no other field (a customer's name, an email) travels on. */
const SubscriptionBody = z.object({
  id: z.string().regex(/^sub_[A-Za-z0-9_]+$/),
  livemode: z.boolean(),
  status: z.string(),
  cancel_at: Unix.nullable().optional(),
  cancel_at_period_end: z.boolean(),
  canceled_at: Unix.nullable().optional(),
  ended_at: Unix.nullable().optional(),
  pause_collection: z.object({ behavior: z.string(), resumes_at: Unix.nullable().optional() }).nullable().optional(),
  items: z.object({ data: z.array(z.object({ current_period_end: Unix.optional() })) }).optional(),
  /** The id, or the object when expanded. Read only for the pending invoice item read. */
  customer: z.union([z.string().regex(/^cus_[A-Za-z0-9_]+$/), z.object({ id: z.string().regex(/^cus_[A-Za-z0-9_]+$/) })]).optional(),
});
type Subscription = z.infer<typeof SubscriptionBody>;

const SessionBody = z.object({
  id: z.string(),
  livemode: z.boolean(),
  subscription: z.union([z.string().regex(/^sub_[A-Za-z0-9_]+$/), SubscriptionBody]).nullable(),
});

const InvoiceList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^in_[A-Za-z0-9_]+$/), status: z.string().nullable().optional() })),
  has_more: z.boolean().optional(),
});

const InvoiceItemList = z.object({
  data: z.array(z.object({ id: z.string().regex(/^ii_[A-Za-z0-9_]+$/) })),
  has_more: z.boolean().optional(),
});

const StripeErrorBody = z.object({ error: z.object({ code: z.string().optional(), type: z.string().optional() }).passthrough() });

type Op = BillingLogRecord["op"];

interface Call {
  readonly op: Op;
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  /** GET and DELETE: the query. POST: the form body. */
  readonly params?: URLSearchParams;
  readonly sessionId: string;
  /** A 404 on this call means the session is unknown (the session read), not a malformed request. */
  readonly notFound?: BillingErrorKind;
  /** After a failure whose answer may have been lost, decides whether the call already took effect. */
  readonly reconcile?: () => Promise<unknown | null>;
}

export function stripeBillingProvider(options: StripeBillingOptions = {}): StripeBillingProvider {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.min(MAX_ATTEMPTS_CEILING, Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const log = options.logger ?? defaultBillingLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const newIdempotencyKey = options.idempotencyKey ?? (() => globalThis.crypto.randomUUID());
  const now = options.now ?? (() => new Date());
  const env = (): BillingEnv => options.env ?? process.env;

  function backoffFor(attempt: number): number {
    return Math.round(random() * Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS));
  }

  function statusKind(status: number, notFound: BillingErrorKind): BillingErrorKind {
    if (status === 401 || status === 403) return "unauthorized";
    if (status === 404) return notFound;
    if (status === 429) return "rate_limited";
    // 409: a concurrent request on the same idempotency key. Retrying later
    // with the same key returns the first request's saved result.
    if (status === 409 || status >= 500) return "upstream";
    return "invalid_request";
  }

  /**
   * One Stripe request with retries. `mode` is the key's mode, logged. The
   * body of a failed response is read only for Stripe's error `code`, an
   * identifier; its message is never read into anything that is kept.
   */
  async function request<T>(key: string, mode: "test" | "live", call: Call, parse: z.ZodType<T>): Promise<T> {
    const idempotencyKey = call.method === "POST" ? newIdempotencyKey() : null;
    const query = call.method !== "POST" && call.params && [...call.params].length > 0 ? `?${call.params.toString()}` : "";
    const url = `${STRIPE_API}${call.path}${query}`;
    const base = { op: call.op, sessionId: call.sessionId, mode };

    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      let shouldRetryHeader: string | null = null;
      try {
        if (attempt > 1 && call.reconcile) {
          const landed = await call.reconcile();
          if (landed !== null) {
            log({ event: "billing.ok", attempt, ms: Date.now() - started, ...base });
            return parse.parse(landed);
          }
        }
        const headers: Record<string, string> = {
          Authorization: `Bearer ${key}`,
          "Stripe-Version": STRIPE_API_VERSION,
        };
        if (call.method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
        if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
        const res = await doFetch(url, {
          method: call.method,
          headers,
          ...(call.method === "POST" ? { body: (call.params ?? new URLSearchParams()).toString() } : {}),
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
        shouldRetryHeader = res.headers.get("stripe-should-retry");
        if (!res.ok) {
          let stripeCode: string | undefined;
          try {
            const parsed = StripeErrorBody.safeParse(await res.json());
            if (parsed.success && parsed.data.error.code && /^[a-z_]{1,64}$/.test(parsed.data.error.code)) stripeCode = parsed.data.error.code;
          } catch {
            // Not JSON. The status is enough.
          }
          const kind = statusKind(res.status, call.notFound ?? "invalid_request");
          throw Object.assign(new BillingError(kind, `Stripe ${call.op} answered ${res.status}${stripeCode ? ` (${stripeCode})` : ""}.`, { status: res.status, sessionId: call.sessionId, attempts: attempt }), { stripeCode });
        }
        let body: unknown;
        try {
          body = await res.json();
        } catch (cause) {
          throw new BillingError("malformed_response", `Stripe ${call.op} returned a body that is not JSON.`, { status: res.status, sessionId: call.sessionId, attempts: attempt, cause });
        }
        const parsed = parse.safeParse(body);
        if (!parsed.success) {
          throw new BillingError("malformed_response", `Stripe ${call.op} returned a body that is not the shape asked for.`, { status: res.status, sessionId: call.sessionId, attempts: attempt });
        }
        log({ event: "billing.ok", attempt, ms: Date.now() - started, status: res.status, ...base });
        return parsed.data;
      } catch (raw) {
        const error = asBillingError(raw, call, attempt);
        const stripeCode = (raw as { stripeCode?: string } | null)?.stripeCode;
        const retryable = isRetryable(error) && shouldRetryHeader !== "false";
        const last = attempt >= maxAttempts || !retryable;
        log({
          event: last ? "billing.error" : "billing.retry",
          attempt,
          ms: Date.now() - started,
          errorKind: error.kind,
          ...(error.status !== null ? { status: error.status } : {}),
          ...(stripeCode ? { stripeCode } : {}),
          ...base,
        });
        if (last) throw error;
        await sleep(backoffFor(attempt));
      }
    }
  }

  function asBillingError(raw: unknown, call: Call, attempt: number): BillingError {
    if (raw instanceof BillingError) return raw;
    const name = (raw as { name?: unknown } | null)?.name;
    if (name === "TimeoutError" || name === "AbortError") {
      return new BillingError("timeout", `Stripe ${call.op} exceeded its ${timeoutMs} ms deadline.`, { sessionId: call.sessionId, attempts: attempt });
    }
    return new BillingError("transport", `Stripe ${call.op} could not complete its request.`, { sessionId: call.sessionId, attempts: attempt, cause: raw });
  }

  function refuse(sessionId: string, code: BillingRefusalCode, message: string, op: Op, mode: "test" | "live"): never {
    log({ event: "billing.error", op, attempt: 1, ms: 0, sessionId, errorKind: "invalid_request", mode });
    throw new BillingError("invalid_request", message, { sessionId, code });
  }

  /**
   * The gate, then the session, then its subscription. A live-mode session id
   * or object is refused while live billing is off, even under a test key,
   * so a mismatched id can never be the thing that moves real money.
   */
  async function open(sessionIdArg: unknown, op: Op): Promise<{ key: string; mode: "test" | "live"; sessionId: string; sub: Subscription }> {
    const sessionId = assertSessionId(sessionIdArg);
    const { key, mode } = gatedSecretKey(env(), options.secretKey);
    const liveOn = liveBillingEnabled(env());
    if (sessionId.startsWith("cs_live_") && !liveOn) throw liveDisabled();
    const session = await request(
      key,
      mode,
      { op: "retrieveSession", method: "GET", path: `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, params: new URLSearchParams([["expand[]", "subscription"]]), sessionId, notFound: "unknown_session" },
      SessionBody,
    );
    if (session.livemode && !liveOn) throw liveDisabled();
    if (session.subscription === null) refuse(sessionId, "no_subscription", "That checkout session started no subscription. Nothing was changed.", op, mode);
    const sub =
      typeof session.subscription === "string"
        ? await request(key, mode, { op: "retrieveSubscription", method: "GET", path: `/v1/subscriptions/${session.subscription}`, sessionId }, SubscriptionBody)
        : session.subscription;
    if (sub.livemode && !liveOn) throw liveDisabled();
    return { key, mode, sessionId, sub };
  }

  function readSubscription(key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op) {
    return request(key, mode, { op, method: "GET", path: `/v1/subscriptions/${subId}`, sessionId }, SubscriptionBody);
  }

  function invoicesIn(status: "open" | "draft", key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op, limit: number) {
    return request(
      key,
      mode,
      {
        op,
        method: "GET",
        path: "/v1/invoices",
        params: new URLSearchParams([
          ["subscription", subId],
          ["status", status],
          ["limit", String(limit)],
        ]),
        sessionId,
      },
      InvoiceList,
    );
  }

  function openInvoices(key: string, mode: "test" | "live", sessionId: string, subId: string, op: Op, limit: number) {
    return invoicesIn("open", key, mode, sessionId, subId, op, limit);
  }

  /** The subscription's customer id, which the pending item read needs. Absent is a malformed answer, never "no items". */
  function customerOf(sub: Subscription, sessionId: string): string {
    const customer = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
    if (!customer) throw new BillingError("malformed_response", "Stripe named no customer for the subscription.", { sessionId });
    return customer;
  }

  /** Whether the subscription's customer has invoice items on no invoice yet. A failed read throws; it never reads as none. */
  async function hasPendingItems(key: string, mode: "test" | "live", sessionId: string, sub: Subscription, op: Op): Promise<boolean> {
    const list = await request(
      key,
      mode,
      {
        op,
        method: "GET",
        path: "/v1/invoiceitems",
        params: new URLSearchParams([
          ["customer", customerOf(sub, sessionId)],
          ["pending", "true"],
          ["limit", "1"],
        ]),
        sessionId,
      },
      InvoiceItemList,
    );
    return list.data.length > 0;
  }

  /** A scheduled cancel on a subscription that has not ended: the flag, or a `cancel_at` date. */
  function cancelScheduledOf(sub: Subscription): boolean {
    return sub.status !== "canceled" && (sub.cancel_at_period_end || typeof sub.cancel_at === "number");
  }

  /** Voids every open invoice of a canceled subscription. The cancel has landed, so a failure here says so by code. */
  async function voidOpenInvoices(key: string, mode: "test" | "live", sessionId: string, subId: string): Promise<number> {
    try {
      const list = await openInvoices(key, mode, sessionId, subId, "cancelSubscription", VOID_LIMIT);
      let voided = 0;
      for (const invoice of list.data) {
        if (invoice.status !== undefined && invoice.status !== null && invoice.status !== "open") continue;
        await request(key, mode, { op: "cancelSubscription", method: "POST", path: `/v1/invoices/${invoice.id}/void`, sessionId }, z.object({ id: z.string() }));
        voided += 1;
      }
      if (list.has_more) throw new BillingError("upstream", `More than ${VOID_LIMIT} open invoices; the rest were not voided.`, { sessionId });
      return voided;
    } catch (error) {
      const cause = error instanceof BillingError ? error : undefined;
      throw new BillingError(
        cause?.kind ?? "transport",
        "The subscription is canceled, but at least one open invoice could not be voided. Repeat the same cancel to finish; it changes nothing else.",
        { sessionId, code: "invoices_not_voided", ...(cause?.status != null ? { status: cause.status } : {}), cause: error },
      );
    }
  }

  function dateOf(unix: number | null | undefined): Date | null {
    return typeof unix === "number" ? new Date(unix * 1000) : null;
  }

  function periodEndOf(sub: Subscription): Date | null {
    const fromCancelAt = dateOf(sub.cancel_at);
    if (fromCancelAt) return fromCancelAt;
    const ends = (sub.items?.data ?? []).map((item) => item.current_period_end).filter((v): v is number => typeof v === "number");
    return ends.length > 0 ? new Date(Math.max(...ends) * 1000) : null;
  }

  const subscriptions: SubscriptionControls = {
    async cancel(args): Promise<SubscriptionCancelResult> {
      const timing = assertCancelTiming(args.timing);
      const { key, mode, sessionId, sub } = await open(args.sessionId, "cancelSubscription");
      const test = mode === "test" && !sub.livemode;

      if (timing === "immediately") {
        let ended = sub;
        let changed = false;
        if (sub.status !== "canceled") {
          ended = await request(
            key,
            mode,
            {
              op: "cancelSubscription",
              method: "DELETE",
              path: `/v1/subscriptions/${sub.id}`,
              params: new URLSearchParams([
                ["invoice_now", "false"],
                ["prorate", "false"],
              ]),
              sessionId,
              // A DELETE whose answer was lost may have landed: read first.
              reconcile: async () => {
                const current = await readSubscription(key, mode, sessionId, sub.id, "cancelSubscription");
                return current.status === "canceled" ? current : null;
              },
            },
            SubscriptionBody,
          );
          changed = true;
        }
        const effectiveAt = dateOf(ended.ended_at) ?? dateOf(ended.canceled_at) ?? now();
        const voidedInvoices = await voidOpenInvoices(key, mode, sessionId, sub.id);
        return { sessionId, timing, effectiveAt, voidedInvoices, changed, test };
      }

      if (sub.status === "canceled") refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be set to cancel at period end.", "cancelSubscription", mode);
      // L6: pending items (prorations included) are collected at the period
      // end, so "You won't be charged after that" would be false. Checked on
      // a repeat too, before the no-change answer, so a held notice is never
      // released over a charge still to come.
      if (await hasPendingItems(key, mode, sessionId, sub, "cancelSubscription")) {
        refuse(sessionId, "pending_charges", "The customer has pending charges that Stripe would collect at the period end. Nothing was changed.", "cancelSubscription", mode);
      }
      if (sub.cancel_at_period_end) {
        const effectiveAt = periodEndOf(sub);
        if (!effectiveAt) throw new BillingError("malformed_response", "Stripe named no period end for a subscription set to cancel.", { sessionId });
        return { sessionId, timing, effectiveAt, voidedInvoices: 0, changed: false, test };
      }
      const updated = await request(
        key,
        mode,
        { op: "cancelSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params: new URLSearchParams([["cancel_at_period_end", "true"]]), sessionId },
        SubscriptionBody,
      );
      const effectiveAt = periodEndOf(updated);
      if (!updated.cancel_at_period_end || !effectiveAt) {
        throw new BillingError("malformed_response", "Stripe did not confirm the cancel at period end.", { sessionId });
      }
      return { sessionId, timing, effectiveAt, voidedInvoices: 0, changed: true, test };
    },

    async pause(args): Promise<SubscriptionPauseResult> {
      const resumesAt = assertResumesAt(args.resumesAt, now());
      const { key, mode, sessionId, sub } = await open(args.sessionId, "pauseSubscription");
      const test = mode === "test" && !sub.livemode;
      if (sub.status === "canceled" || sub.status === "incomplete_expired") {
        refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be paused.", "pauseSubscription", mode);
      }
      // L4: a cancel-scheduled subscription is refused, before the no-change
      // answer, so a repeat never re-confirms a pause the cancel will end.
      if (cancelScheduledOf(sub)) {
        refuse(sessionId, "cancel_pending", "The subscription is already set to cancel, so it cannot be paused. Nothing was changed.", "pauseSubscription", mode);
      }
      const wanted = resumesAt ? Math.floor(resumesAt.getTime() / 1000) : null;
      const current = sub.pause_collection ?? null;
      if (current && current.behavior === "void" && (current.resumes_at ?? null) === wanted) {
        return { sessionId, resumesAt: dateOf(wanted), changed: false, test };
      }
      const unpaid = await openInvoices(key, mode, sessionId, sub.id, "pauseSubscription", 1);
      if (unpaid.data.length > 0) {
        refuse(sessionId, "open_invoice", "The subscription has an unpaid invoice that would keep being retried during a pause. Nothing was changed.", "pauseSubscription", mode);
      }
      // L4a: a draft made before the pause is outside `void`'s reach and can
      // finalize and charge for the paused time. Any draft refuses; a failed
      // read throws above and refuses too. Nothing here deletes, voids or
      // finalizes the draft to get past this: that is a money decision.
      const drafts = await invoicesIn("draft", key, mode, sessionId, sub.id, "pauseSubscription", 1);
      if (drafts.data.length > 0) {
        refuse(sessionId, "draft_invoice", "The subscription has a draft invoice that could still charge for the paused time. Nothing was changed.", "pauseSubscription", mode);
      }
      const params = new URLSearchParams([["pause_collection[behavior]", "void"]]);
      if (wanted !== null) params.append("pause_collection[resumes_at]", String(wanted));
      else if (current?.resumes_at != null) params.append("pause_collection[resumes_at]", "");
      const updated = await request(key, mode, { op: "pauseSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params, sessionId }, SubscriptionBody);
      if (updated.pause_collection?.behavior !== "void") throw new BillingError("malformed_response", "Stripe did not confirm the pause.", { sessionId });
      return { sessionId, resumesAt: dateOf(updated.pause_collection.resumes_at), changed: true, test };
    },

    async inspect(args): Promise<SubscriptionInspection> {
      const { key, mode, sessionId, sub } = await open(args.sessionId, "inspectSubscription");
      const status = sub.status as SubscriptionStatus;
      if (!(SUBSCRIPTION_STATUSES as readonly string[]).includes(status)) {
        throw new BillingError("malformed_response", "Stripe reported a subscription status this adapter does not know.", { sessionId });
      }
      const unpaid = await openInvoices(key, mode, sessionId, sub.id, "inspectSubscription", 1);
      const drafts = await invoicesIn("draft", key, mode, sessionId, sub.id, "inspectSubscription", 1);
      const pending = await hasPendingItems(key, mode, sessionId, sub, "inspectSubscription");
      const cancelScheduled = cancelScheduledOf(sub);
      return {
        sessionId,
        status,
        paused: Boolean(sub.pause_collection),
        resumesAt: dateOf(sub.pause_collection?.resumes_at),
        cancelAtPeriodEnd: sub.cancel_at_period_end,
        cancelAt: cancelScheduled ? periodEndOf(sub) : null,
        cancelScheduled,
        hasOpenInvoice: unpaid.data.length > 0,
        hasDraftInvoice: drafts.data.length > 0,
        hasPendingItems: pending,
        test: mode === "test" && !sub.livemode,
      };
    },

    async resume(args): Promise<SubscriptionResumeResult> {
      const { key, mode, sessionId, sub } = await open(args.sessionId, "resumeSubscription");
      const test = mode === "test" && !sub.livemode;
      if (sub.status === "canceled" || sub.status === "incomplete_expired") {
        refuse(sessionId, "subscription_canceled", "The subscription is already canceled, so it cannot be resumed.", "resumeSubscription", mode);
      }
      if (!sub.pause_collection) return { sessionId, changed: false, test };
      const updated = await request(
        key,
        mode,
        { op: "resumeSubscription", method: "POST", path: `/v1/subscriptions/${sub.id}`, params: new URLSearchParams([["pause_collection", ""]]), sessionId },
        SubscriptionBody,
      );
      if (updated.pause_collection) throw new BillingError("malformed_response", "Stripe did not confirm the resume.", { sessionId });
      return { sessionId, changed: true, test };
    },
  };

  return {
    async createCheckoutSession() {
      throw new BillingError("not_configured", NOT_IMPLEMENTED);
    },
    onEvent() {
      throw new BillingError("not_configured", NOT_IMPLEMENTED);
    },
    subscriptions,
  };
}
