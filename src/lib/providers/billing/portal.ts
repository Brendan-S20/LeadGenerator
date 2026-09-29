/**
 * The customer billing portal: a short-lived page on the billing provider
 * where a customer updates the card on file (INV-28 L10-gg5). The account
 * page's past-due line asks for exactly that act, so this is the control that
 * makes the line true.
 *
 * The vocabulary is ours (ADR-0005): a checkout session id in, a URL and a
 * test flag out. The Stripe adapter maps it onto `POST
 * /v1/billing_portal/sessions`; the fake answers a deterministic local path.
 *
 * WHAT THE PORTAL MAY DO. Update the payment method, nothing else that
 * changes the subscription. Cancel goes through our own flow and its approved
 * notice; a plan switch has no approved copy and no notice. The Stripe adapter
 * therefore reads the portal configuration a session would use BEFORE it
 * creates one, passes that configuration's id explicitly on the create, and
 * refuses (`not_configured`, code `portal_misconfigured`) unless payment
 * method update is on and subscription cancel, subscription update (plan or
 * quantity), customer information update and every other feature, a pause
 * feature included, are off. Invoice history (read only) is the one other
 * feature tolerated, since it changes nothing. A feature Stripe adds later is
 * off or refused: the rule is an allowlist, not a list of known dangers.
 * The Dashboard toggle is the setting; this check is what makes forgetting it
 * a refusal, not a customer canceling around our notice (INV-28, ruling
 * 2026-09-27 sprint hh, portal conditions 1 and 2). A failed read refuses too:
 * it throws, and no session is created.
 *
 * THE GATE is the lifecycle's (`./lifecycle`), unchanged: `not_configured`
 * without a usable key, `live_disabled` for a live key or a live-mode session,
 * configuration or portal session while BILLING_LIVE_ENABLED is not exactly
 * `true`. A portal session moves no money by itself, but it is the page where
 * a live card is replaced and a past-due invoice retried, so it waits on the
 * same switch as everything else that touches live billing.
 *
 * THE RETURN URL is where Stripe sends the customer back. It is ours to
 * choose and never a caller's free text: https on the control domain
 * (CONTROL_DOMAIN, default `customerready.app`, default port only), or
 * localhost (`localhost`, `127.0.0.1`, `[::1]`, http or https, any port) for
 * a test-mode key or the fake only. No credentials in the URL, at most 2048
 * characters. Anything else is `invalid_request` before any request.
 */

import { BillingError } from "./errors";
import type { BillingEnv } from "./lifecycle";

export interface PortalSessionArgs {
  /** The tenant's `activeSessionId`: the Checkout Session that started the subscription. The customer is resolved from it. */
  readonly sessionId: string;
  /** Where the portal's return link lands. See the module comment for what is accepted. */
  readonly returnUrl: string;
}

export interface PortalSessionResult {
  /**
   * Where to send the customer: Stripe's short-lived portal URL, or the
   * fake's local path. It carries a secret, so it is handed to one redirect
   * and never stored or logged.
   */
  readonly url: string;
  /** True for a Stripe test-mode (or fake) portal session. */
  readonly test: boolean;
}

/**
 * A separate interface from `SubscriptionControls` so the console's callers
 * and their test doubles, which only pause, cancel and read, need not
 * implement it. Both adapters provide it on `subscriptions`, and
 * `billingPortalFromEnv` (`./select`) is the entry point.
 */
export interface SubscriptionPortal {
  portalSession(args: PortalSessionArgs): Promise<PortalSessionResult>;
}

export const CONTROL_DOMAIN_ENV = "CONTROL_DOMAIN";
/**
 * The same default as `src/middleware.ts`, which this directory may not
 * import: the bare domain (Brendan, 2026-09-29, docs/12). `origin.test.ts`
 * pins every copy of the default equal.
 */
export const DEFAULT_CONTROL_DOMAIN = "customerready.app";
/** Optional: a `bpc_` id pinning the portal configuration. Unset, Stripe's default configuration is read and checked. */
export const STRIPE_PORTAL_CONFIGURATION_ID_ENV = "STRIPE_PORTAL_CONFIGURATION_ID";

const MAX_RETURN_URL = 2048;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function controlDomainOf(env: BillingEnv): string {
  const configured = env[CONTROL_DOMAIN_ENV]?.trim().toLowerCase() ?? "";
  return configured === "" ? DEFAULT_CONTROL_DOMAIN : configured;
}

/**
 * The return URL, parsed and normalized, or `invalid_request`. `allowLocalhost`
 * is true for a test-mode key and the fake, false for a live key: a live
 * portal returning to a developer's machine is a misconfiguration, not a
 * convenience. The message never echoes the URL.
 */
export function assertReturnUrl(returnUrl: unknown, rules: { readonly controlDomain: string; readonly allowLocalhost: boolean }): string {
  const bad = (why: string): never => {
    throw new BillingError("invalid_request", `A portal session needs a return URL ${why}.`);
  };
  if (typeof returnUrl !== "string" || returnUrl.trim() === "") return bad("(an absolute URL string)");
  if (returnUrl.length > MAX_RETURN_URL) return bad(`of at most ${MAX_RETURN_URL} characters`);
  let url: URL;
  try {
    url = new URL(returnUrl);
  } catch {
    return bad("that parses as an absolute URL");
  }
  if (url.username !== "" || url.password !== "") return bad("with no credentials in it");
  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host)) {
    if (!rules.allowLocalhost) return bad("on the control domain; localhost is refused for a live key");
    if (url.protocol !== "http:" && url.protocol !== "https:") return bad("over http or https");
    return url.href;
  }
  if (url.protocol !== "https:") return bad("over https");
  if (host !== rules.controlDomain.toLowerCase() || url.port !== "") return bad("on the control domain");
  return url.href;
}

/** A portal configuration id as Stripe mints them. */
export const PORTAL_CONFIGURATION_ID = /^bpc_[A-Za-z0-9_]{1,200}$/;

/** The features the check reads, in our terms. */
export interface PortalFeatures {
  readonly paymentMethodUpdate: boolean;
  readonly subscriptionCancel: boolean;
  readonly subscriptionUpdate: boolean;
  readonly customerUpdate: boolean;
  /** Any other feature the configuration reports as enabled (a pause feature, anything new), by Stripe's name. Invoice history is never listed here. */
  readonly otherEnabled: readonly string[];
}

/** The features, besides payment method update, that may be on. */
export const PORTAL_FEATURES_TOLERATED: readonly string[] = Object.freeze(["invoice_history"]);

/**
 * Null when the configuration allows exactly what the account page offers,
 * else the reason, naming the Dashboard setting and never a customer's data.
 */
export function portalMisconfiguration(features: PortalFeatures): string | null {
  const wrong: string[] = [];
  if (!features.paymentMethodUpdate) wrong.push("payment method update is off (it must be on)");
  if (features.subscriptionCancel) wrong.push("cancel subscriptions is on (cancel goes through our own flow and its notice)");
  if (features.subscriptionUpdate) wrong.push("switch plans is on (no approved copy or notice covers a plan change)");
  if (features.customerUpdate) wrong.push("customer information update is on (payment method update only)");
  for (const name of features.otherEnabled) wrong.push(`${/^[a-z_]{1,64}$/.test(name) ? name : "an unrecognized feature"} is on (payment method update only)`);
  return wrong.length === 0 ? null : `The Stripe customer portal is not configured for card updates only: ${wrong.join("; ")}. No portal session was created.`;
}
