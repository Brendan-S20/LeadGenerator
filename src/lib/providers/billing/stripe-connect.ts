/**
 * Stripe Connect for shop payouts (issue #174, ADR-0051). Each business is
 * paid into its own Stripe account. This file is the adapter: plain `fetch`,
 * no Stripe SDK (ADR-0005, ADR-0031).
 *
 * THE ACCOUNT MODEL. Brendan, 2026-11-10: "Standard Stripe accounts for CR
 * stores". Stripe's current Accounts API describes an account by its
 * `controller` settings instead of a `type`. The settings that match a
 * Standard account, and the ones this adapter sends on every create:
 *
 *   controller[stripe_dashboard][type]  full     the business owns the full Stripe Dashboard
 *   controller[fees][payer]             account  the business pays Stripe's processing fees
 *   controller[losses][payments]        stripe   Stripe, not CustomerReady, owns negative balances
 *   controller[requirement_collection]  stripe   Stripe collects and verifies identity
 *
 * Charges, from a later phase, are direct charges on the connected account
 * through hosted Checkout, so the business is the merchant of record. No
 * application fee is collected (Brendan, 2026-11-10: "no sales cut"), and
 * this file has no code path that sets one.
 *
 * THE STRIPE-ACCOUNT HEADER. A call made on behalf of a connected account
 * (`retrieveAccount`) sends `Stripe-Account: acct_...` under the platform key.
 * A platform call (`createAccount`, `createAccountLink`) sends none.
 *
 * THE GATE. Test mode only in this phase. A call refuses with:
 *   not_configured  STRIPE_SECRET_KEY unset, empty, or not a secret or restricted key;
 *   live_disabled   a live key (`sk_live_`, `rk_live_`), always: going live is a
 *                   code change Brendan approves, not an environment flip.
 * Every answer from Stripe must say `livemode: false`, or it is refused as
 * `malformed_response`.
 *
 * Shapes read against docs.stripe.com/api/accounts/create, /api/account_links
 * and /connect/migrate-to-controller-properties as of the knowledge this was
 * written from. Unexercised against Stripe: no call was made from the session
 * that wrote it. The first test-mode run is Brendan's (ADR-0051).
 */

import { z } from "zod";
import { BillingError, type BillingErrorKind } from "./errors";
import { assertReturnUrl, controlDomainOf } from "./portal";
import { STRIPE_API_VERSION } from "./stripe";
import type { BillingEnv } from "./lifecycle";

/** Live Connect is off in code. Flipping it is Brendan's call on a later PR. */
export const CONNECT_LIVE_ALLOWED = false as boolean;

export const CONNECTED_ACCOUNT_ID = /^acct_[A-Za-z0-9]{1,255}$/;

const STRIPE_API = "https://api.stripe.com";
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 2;

/** The controller settings that make a Standard-equivalent account. Fixed, never a caller's choice. */
export const STANDARD_CONTROLLER: ReadonlyArray<readonly [string, string]> = Object.freeze([
  ["controller[stripe_dashboard][type]", "full"],
  ["controller[fees][payer]", "account"],
  ["controller[losses][payments]", "stripe"],
  ["controller[requirement_collection]", "stripe"],
] as const);

/** What we keep from a Stripe account: capability flags only, never the business's name, email, bank or identity. */
export interface ConnectedAccountSnapshot {
  readonly accountId: string;
  readonly chargesEnabled: boolean;
  readonly payoutsEnabled: boolean;
  readonly detailsSubmitted: boolean;
  /** Stripe's `requirements.disabled_reason`, an identifier such as `requirements.past_due`, or null. */
  readonly disabledReason: string | null;
  readonly livemode: boolean;
}

export const StripeAccountObject = z.object({
  id: z.string().regex(CONNECTED_ACCOUNT_ID),
  object: z.literal("account"),
  charges_enabled: z.boolean(),
  payouts_enabled: z.boolean(),
  details_submitted: z.boolean(),
  livemode: z.boolean().optional(),
  requirements: z
    .object({ disabled_reason: z.string().max(200).nullable().optional() })
    .passthrough()
    .nullable()
    .optional(),
});

export function snapshotOf(raw: z.infer<typeof StripeAccountObject>, livemode: boolean): ConnectedAccountSnapshot {
  const reason = raw.requirements?.disabled_reason ?? null;
  return {
    accountId: raw.id,
    chargesEnabled: raw.charges_enabled,
    payoutsEnabled: raw.payouts_enabled,
    detailsSubmitted: raw.details_submitted,
    disabledReason: reason !== null && /^[a-z_.]{1,100}$/.test(reason) ? reason : reason === null ? null : "other",
    livemode: raw.livemode ?? livemode,
  };
}

const AccountLinkObject = z.object({
  object: z.literal("account_link"),
  url: z.string().url().startsWith("https://"),
  expires_at: z.number().int(),
});

const StripeErrorBody = z.object({ error: z.object({ code: z.string().optional() }).passthrough() });

export interface StripeConnectOptions {
  readonly env?: BillingEnv;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface CreateAccountLinkArgs {
  readonly accountId: string;
  /** Where Stripe sends the owner when the link expired or was reused. Held to the portal return URL rule. */
  readonly refreshUrl: string;
  /** Where Stripe sends the owner after onboarding, finished or not. Held to the same rule. */
  readonly returnUrl: string;
}

export interface StripeConnectProvider {
  /**
   * POST /v1/accounts with the Standard controller settings. The idempotency
   * key is the caller's, derived from the tenant, so a double click or a
   * retry inside Stripe's 24 hours makes one account, not two.
   */
  createAccount(args: { readonly tenantSlug: string; readonly idempotencyKey: string }): Promise<ConnectedAccountSnapshot>;
  /** POST /v1/account_links, type `account_onboarding`. The URL is short lived and carries a secret: one redirect, never stored. */
  createAccountLink(args: CreateAccountLinkArgs): Promise<{ readonly url: string; readonly expiresAt: Date }>;
  /** GET /v1/account with `Stripe-Account`: the connected account's own view of itself. */
  retrieveAccount(accountId: string): Promise<ConnectedAccountSnapshot>;
}

function testKey(env: BillingEnv): string {
  const key = (env.STRIPE_SECRET_KEY ?? "").trim();
  if (/^(sk|rk)_live_[A-Za-z0-9]+$/.test(key)) {
    if (!CONNECT_LIVE_ALLOWED) throw new BillingError("live_disabled", "Stripe Connect is test mode only. A live key is refused.");
    return key;
  }
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key)) throw new BillingError("not_configured", "STRIPE_SECRET_KEY is not a Stripe test secret key.");
  return key;
}

function statusKind(status: number): BillingErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 409 || status >= 500) return "upstream";
  return "invalid_request";
}

export function assertAccountId(value: unknown): string {
  if (typeof value !== "string" || !CONNECTED_ACCOUNT_ID.test(value)) throw new BillingError("invalid_request", "That is not a connected account id.");
  return value;
}

/** One call to Stripe under the Connect rules: a test key, the pinned API version, an idempotency key on every POST, one retry on a transient failure. */
export type ConnectCall = { method: "GET" | "POST"; path: string; params?: URLSearchParams; account?: string; idempotencyKey?: string };

export async function connectRequest<T>(options: StripeConnectOptions, op: string, call: ConnectCall, parse: z.ZodType<T>): Promise<T> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const key = testKey(options.env ?? process.env);
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_API_VERSION };
  if (call.account) headers["Stripe-Account"] = assertAccountId(call.account);
  if (call.method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    // Every POST carries a key, so the one retry below can never make a second object.
    headers["Idempotency-Key"] = call.idempotencyKey ?? globalThis.crypto.randomUUID();
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await doFetch(`${STRIPE_API}${call.path}`, {
        method: call.method,
        headers,
        ...(call.method === "POST" ? { body: (call.params ?? new URLSearchParams()).toString() } : {}),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        let code: string | undefined;
        try {
          const body = StripeErrorBody.safeParse(await res.json());
          if (body.success && body.data.error.code && /^[a-z_]{1,64}$/.test(body.data.error.code)) code = body.data.error.code;
        } catch {
          // Not JSON. The status is enough.
        }
        throw new BillingError(statusKind(res.status), `Stripe ${op} answered ${res.status}${code ? ` (${code})` : ""}.`, { status: res.status, attempts: attempt });
      }
      let body: unknown;
      try {
        body = await res.json();
      } catch (cause) {
        throw new BillingError("malformed_response", `Stripe ${op} returned a body that is not JSON.`, { attempts: attempt, cause });
      }
      const parsed = parse.safeParse(body);
      if (!parsed.success) throw new BillingError("malformed_response", `Stripe ${op} returned a body that is not the shape asked for.`, { attempts: attempt });
      return parsed.data;
    } catch (raw) {
      const name = (raw as { name?: unknown } | null)?.name;
      const error =
        raw instanceof BillingError
          ? raw
          : name === "TimeoutError" || name === "AbortError"
            ? new BillingError("timeout", `Stripe ${op} exceeded its ${timeoutMs} ms deadline.`, { attempts: attempt })
            : new BillingError("transport", `Stripe ${op} could not complete its request.`, { attempts: attempt, cause: raw });
      const retryable = error.kind === "upstream" || error.kind === "rate_limited" || error.kind === "timeout" || error.kind === "transport";
      if (!retryable || attempt >= MAX_ATTEMPTS) throw error;
      await sleep(250 * attempt);
    }
  }
}

export function stripeConnectProvider(options: StripeConnectOptions = {}): StripeConnectProvider {
  const env = (): BillingEnv => options.env ?? process.env;
  const request = <T>(op: string, call: ConnectCall, parse: z.ZodType<T>): Promise<T> => connectRequest(options, op, call, parse);

  function testOnly(snapshot: ConnectedAccountSnapshot, op: string): ConnectedAccountSnapshot {
    if (snapshot.livemode) throw new BillingError("malformed_response", `Stripe ${op} answered with a live-mode account under a test key.`);
    return snapshot;
  }

  return {
    async createAccount({ tenantSlug, idempotencyKey }) {
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(tenantSlug)) throw new BillingError("invalid_request", "That is not a tenant slug.");
      if (!/^[A-Za-z0-9:_-]{8,200}$/.test(idempotencyKey)) throw new BillingError("invalid_request", "An account create needs a stable idempotency key.");
      const params = new URLSearchParams();
      for (const [k, v] of STANDARD_CONTROLLER) params.append(k, v);
      params.append("metadata[tenant_slug]", tenantSlug);
      const raw = await request("connect.createAccount", { method: "POST", path: "/v1/accounts", params, idempotencyKey }, StripeAccountObject);
      return testOnly(snapshotOf(raw, false), "connect.createAccount");
    },

    async createAccountLink({ accountId, refreshUrl, returnUrl }) {
      const rules = { controlDomain: controlDomainOf(env()), allowLocalhost: true };
      const params = new URLSearchParams();
      params.append("account", assertAccountId(accountId));
      params.append("type", "account_onboarding");
      params.append("refresh_url", assertReturnUrl(refreshUrl, rules));
      params.append("return_url", assertReturnUrl(returnUrl, rules));
      const link = await request("connect.createAccountLink", { method: "POST", path: "/v1/account_links", params }, AccountLinkObject);
      return { url: link.url, expiresAt: new Date(link.expires_at * 1000) };
    },

    async retrieveAccount(accountId) {
      const raw = await request("connect.retrieveAccount", { method: "GET", path: "/v1/account", account: assertAccountId(accountId) }, StripeAccountObject);
      if (raw.id !== accountId) throw new BillingError("malformed_response", "Stripe connect.retrieveAccount answered for a different account.");
      return testOnly(snapshotOf(raw, false), "connect.retrieveAccount");
    },
  };
}
