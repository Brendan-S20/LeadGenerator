import { DB_URL_VARIABLES, testEnvProductionHazards, supabaseUrlIsProduction } from "@/lib/env/prod-guard";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "@/lib/providers/billing/stripe-test-setup";
import { STRIPE_PRICE_ENV } from "@/lib/providers/billing/stripe-invoice";
import type { TierId } from "@/lib/providers/billing/tiers";

/**
 * The checkout test run for brendan-test-roofing, Stripe TEST mode only.
 *
 * Four steps, in order, against the Stripe REST API: pay (Foundation $149),
 * plan change (to Growth $299), card update (a second test card), cancel (at
 * period end). Command $549 is price-checked but not bought.
 *
 * Nothing here runs on import. `scripts/checkout-test-run.ts` calls it, only
 * with `--execute`; nothing in the app, package.json or CI calls it.
 *
 * Refuses before any network call unless ALL hold:
 *   - the slug is exactly brendan-test-roofing;
 *   - STRIPE_SECRET_KEY is sk_test_ and STRIPE_PUBLISHABLE_KEY is pk_test_,
 *     and no variable holds a live Stripe key;
 *   - no variable points at the production database (north-leads,
 *     elbcbgvlkhavoebnepes), and every database address variable is
 *     loopback or a local socket (any hosted database refuses);
 *   - not CI, not a Vercel production deploy, not NODE_ENV=production;
 *   - all three price ids are set.
 * Then refuses before any write unless the key is the sandbox account's and
 * each price is the tier's own amount in usd, monthly, test mode. Every
 * response must say livemode false, or the run stops.
 *
 * It never uses a Payment Link or hosted checkout page (the $1 link
 * included), never calls /v1/charges, and touches no database. Reads names
 * and tests values; never prints a key.
 */

export const CHECKOUT_TEST_SLUG = "brendan-test-roofing";
export const CHECKOUT_TEST_CENTS: Readonly<Record<TierId, number>> = Object.freeze({ foundation: 14900, growth: 29900, command: 54900 });
/** Stripe's fixed test-mode card tokens. They only exist in test mode. */
export const TEST_CARD_FIRST = "pm_card_visa";
export const TEST_CARD_SECOND = "pm_card_mastercard";

export const CHECKOUT_TEST_STEPS = ["pay", "plan_change", "card_update", "cancel"] as const;
export type CheckoutTestStep = (typeof CHECKOUT_TEST_STEPS)[number];

type Env = Readonly<Record<string, string | undefined>>;
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class CheckoutTestRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckoutTestRefusal";
  }
}

const LIVE_KEY = /^(sk|rk|pk)_live_/;
const DB_NAME = /SUPABASE|POSTGRES|DATABASE|(^|_)PG|(^|_)DB(_|$)/i;
const ADDRESS_NAME = /(URL|URI|DSN|HOST)$/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** A database address this run accepts: loopback or a local socket path. Anything else, unparseable included, is refused. */
function isLocalDbAddress(raw: string): boolean {
  const v = raw.trim();
  if (v.startsWith("/")) return true;
  if (LOCAL_HOSTS.has(v.toLowerCase())) return true;
  try {
    const u = new URL(v);
    if (u.hostname === "" && (u.searchParams.get("host") ?? "").startsWith("/")) return true;
    return LOCAL_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Names of database address variables that point anywhere but this machine. */
function remoteDbVariables(env: Env): string[] {
  return Object.keys(env)
    .filter((n) => DB_URL_VARIABLES.includes(n) || (DB_NAME.test(n) && ADDRESS_NAME.test(n)))
    .filter((n) => (env[n]?.trim() ?? "") !== "" && !isLocalDbAddress(env[n]!))
    .sort();
}

/** Every reason this environment may not run. Empty means the offline checks pass. */
export function checkoutTestRefusals(slug: string, env: Env): string[] {
  const out: string[] = [];
  if (slug !== CHECKOUT_TEST_SLUG) out.push(`slug: only ${CHECKOUT_TEST_SLUG} may run`);
  if (!/^sk_test_[A-Za-z0-9]+$/.test((env.STRIPE_SECRET_KEY ?? "").trim())) out.push("STRIPE_SECRET_KEY is not a test-mode secret key (sk_test_)");
  if (!/^pk_test_[A-Za-z0-9]+$/.test((env.STRIPE_PUBLISHABLE_KEY ?? "").trim())) out.push("STRIPE_PUBLISHABLE_KEY is not a test-mode publishable key (pk_test_)");
  for (const [name, value] of Object.entries(env)) if (value && LIVE_KEY.test(value.trim())) out.push(`${name} holds a live Stripe key`);
  try {
    for (const hazard of testEnvProductionHazards(env)) out.push(`database: ${hazard}`);
    if (env.DATA_BACKEND?.trim() === "postgres" && supabaseUrlIsProduction(env.SUPABASE_URL)) out.push("database: SUPABASE_URL is production or hosted");
    for (const name of remoteDbVariables(env)) out.push(`database: ${name} is not on this machine`);
  } catch {
    out.push("database: could not be checked");
  }
  const lower = (n: string) => env[n]?.trim().toLowerCase() ?? "";
  if (lower("CI") !== "" && lower("CI") !== "false" && lower("CI") !== "0") out.push("CI is set: this never runs in CI");
  if (lower("VERCEL_ENV") === "production" || lower("VERCEL_TARGET_ENV") === "production" || lower("NODE_ENV") === "production") out.push("production deploy");
  for (const tier of Object.keys(CHECKOUT_TEST_CENTS) as TierId[]) {
    if (!/^price_[A-Za-z0-9]+$/.test((env[STRIPE_PRICE_ENV[tier]] ?? "").trim())) out.push(`${STRIPE_PRICE_ENV[tier]} is not set to a price id`);
  }
  return out;
}

export interface CheckoutTestReport {
  readonly customerId: string;
  readonly subscriptionId: string;
  readonly steps: ReadonlyArray<{ readonly step: CheckoutTestStep; readonly status: string }>;
}

type Obj = Record<string, unknown>;

/** Runs the four steps. Call only after a person chose to; the script requires --execute. */
export async function runCheckoutTest(slug: string, env: Env, fetchImpl: FetchLike, log: (line: string) => void = () => {}): Promise<CheckoutTestReport> {
  const refusals = checkoutTestRefusals(slug, env);
  if (refusals.length > 0) throw new CheckoutTestRefusal(`Refused before any Stripe call:\n- ${refusals.join("\n- ")}`);
  const key = env.STRIPE_SECRET_KEY!.trim();
  const runId = `cr-checkout-test-${Date.now()}`;

  async function call(method: "GET" | "POST", path: string, params?: Record<string, string>, idem?: string): Promise<Obj> {
    if (!path.startsWith("/v1/") || /payment_links|checkout\/sessions|\/v1\/charges/.test(path)) throw new CheckoutTestRefusal(`Refused path ${path}`);
    const body = params ? new URLSearchParams(params).toString() : undefined;
    const headers: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" };
    if (idem) headers["Idempotency-Key"] = `${runId}-${idem}`;
    const url = `https://api.stripe.com${path}${method === "GET" && body ? `?${body}` : ""}`;
    const res = await fetchImpl(url, { method, headers, body: method === "POST" ? body : undefined });
    const json = (await res.json()) as Obj;
    if (!res.ok) throw new CheckoutTestRefusal(`Stripe said ${res.status} on ${method} ${path}. The run stopped there.`);
    if (path !== "/v1/account" && json.livemode !== false) throw new CheckoutTestRefusal(`Stripe answered ${path} without livemode false. The run stopped there.`);
    return json;
  }

  const account = await call("GET", "/v1/account");
  if (account.id !== STRIPE_SANDBOX_ACCOUNT_ID) throw new CheckoutTestRefusal("The key is not the CustomerReady sandbox account's. Nothing was written.");
  const prices = {} as Record<TierId, string>;
  for (const tier of Object.keys(CHECKOUT_TEST_CENTS) as TierId[]) {
    const id = env[STRIPE_PRICE_ENV[tier]]!.trim();
    const p = await call("GET", `/v1/prices/${id}`);
    const rec = p.recurring as Obj | null | undefined;
    if (p.unit_amount !== CHECKOUT_TEST_CENTS[tier] || p.currency !== "usd" || rec?.interval !== "month" || p.active !== true) {
      throw new CheckoutTestRefusal(`${STRIPE_PRICE_ENV[tier]} is not $${CHECKOUT_TEST_CENTS[tier] / 100}/month in usd. Nothing was written.`);
    }
    prices[tier] = id;
  }
  log("Offline checks, sandbox account and $149/$299/$549 prices passed.");

  const steps: Array<{ step: CheckoutTestStep; status: string }> = [];
  const meta = { "metadata[slug]": CHECKOUT_TEST_SLUG, "metadata[cr_checkout_test]": runId };

  // 1. pay: Foundation with the first test card.
  const customer = await call("POST", "/v1/customers", { ...meta, description: `checkout test ${CHECKOUT_TEST_SLUG}` }, "customer");
  const customerId = String(customer.id);
  const card1 = await call("POST", `/v1/payment_methods/${TEST_CARD_FIRST}/attach`, { customer: customerId }, "card1");
  const pm1 = typeof card1.id === "string" ? card1.id : "";
  if (!pm1) throw new CheckoutTestRefusal("The first test card did not attach. The run stopped there.");
  await call("POST", `/v1/customers/${customerId}`, { "invoice_settings[default_payment_method]": pm1 }, "default1");
  const sub = await call("POST", "/v1/subscriptions", { ...meta, customer: customerId, "items[0][price]": prices.foundation }, "subscribe");
  const subscriptionId = String(sub.id);
  steps.push({ step: "pay", status: String(sub.status) });
  log(`pay: subscription ${String(sub.status)} on Foundation $149.`);

  // 2. plan change: Foundation to Growth, prorated.
  const itemId = String((((sub.items as Obj | undefined)?.data as Obj[] | undefined)?.[0] as Obj | undefined)?.id ?? "");
  if (!itemId) throw new CheckoutTestRefusal("The subscription had no item to change. The run stopped there.");
  const changed = await call("POST", `/v1/subscriptions/${subscriptionId}`, { "items[0][id]": itemId, "items[0][price]": prices.growth, proration_behavior: "create_prorations" }, "plan");
  steps.push({ step: "plan_change", status: String(changed.status) });
  log(`plan change: subscription ${String(changed.status)} on Growth $299.`);

  // 3. card update: second test card becomes the default.
  const card2 = await call("POST", `/v1/payment_methods/${TEST_CARD_SECOND}/attach`, { customer: customerId }, "card2");
  const pm2 = String(card2.id);
  await call("POST", `/v1/customers/${customerId}`, { "invoice_settings[default_payment_method]": pm2 }, "default2");
  const updated = await call("POST", `/v1/subscriptions/${subscriptionId}`, { default_payment_method: pm2 }, "subcard");
  steps.push({ step: "card_update", status: String(updated.status) });
  log("card update: second test card is now the default.");

  // 4. cancel at period end, as the account page does.
  const canceled = await call("POST", `/v1/subscriptions/${subscriptionId}`, { cancel_at_period_end: "true" }, "cancel");
  steps.push({ step: "cancel", status: canceled.cancel_at_period_end === true ? "cancels_at_period_end" : String(canceled.status) });
  log("cancel: set to end at the period end.");

  return { customerId, subscriptionId, steps };
}
