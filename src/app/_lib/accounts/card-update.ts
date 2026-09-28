import { CONTROL_DOMAIN_ENV, type SubscriptionPortal } from "@/lib/providers/billing";
import { DEFAULT_CONTROL_DOMAIN } from "@/lib/providers/billing/portal";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";

/**
 * The account page's "Update your card" control (L10-gg5; docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines and the past-due
 * control", and the queen's binding conditions for its wiring).
 *
 *   1. The portal session is opened for the SIGNED-IN account's own
 *      subscription: the slug comes from the session, the checkout session
 *      id from that slug's own record. Nothing from the request (a form
 *      field, the query, the path) is read, so one customer can never open
 *      another's portal. This function takes no request at all.
 *   2. Past due only, as the button renders.
 *   3. Every refusal or error from the portal call, the live gate
 *      (`live_disabled`) and the configuration allowlist
 *      (`portal_misconfigured`) included, is one outcome: the page shows the
 *      approved failure line and nothing was changed. No "card updated"
 *      message exists on the way back: the state line moves on the webhook
 *      alone.
 *   4. The return URL is the control host's /account: https on
 *      CONTROL_DOMAIN, or the request's own localhost origin in development
 *      (the provider accepts localhost only under a test key or the fake).
 */

export interface CardUpdateDeps {
  readonly loadRecord: (slug: string) => Promise<SubscriptionRecord>;
  /** The portal the environment selects (`billingPortalFromEnv`). */
  readonly portal: () => SubscriptionPortal;
  readonly returnUrl: string;
}

export type CardUpdateOutcome =
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "refused"; readonly why: "not_past_due" | "no_session" | "portal_failed" };

export async function openCardUpdate(signedInSlug: string, deps: CardUpdateDeps): Promise<CardUpdateOutcome> {
  let record: SubscriptionRecord;
  try {
    record = await deps.loadRecord(signedInSlug);
  } catch {
    return { kind: "refused", why: "portal_failed" };
  }
  if (record.state !== "past_due") return { kind: "refused", why: "not_past_due" };
  if (!record.activeSessionId) return { kind: "refused", why: "no_session" };
  try {
    const { url } = await deps.portal().portalSession({ sessionId: record.activeSessionId, returnUrl: deps.returnUrl });
    return { kind: "redirect", url };
  } catch (err) {
    console.error(`[account] card update portal refused: ${errorLabel(err)}`);
    return { kind: "refused", why: "portal_failed" };
  }
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Where the portal sends the customer back: the control host's /account. */
export function accountReturnUrl(requestOrigin: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  try {
    const url = new URL(requestOrigin);
    if (LOCAL_HOSTS.has(url.hostname)) return `${url.origin}/account`;
  } catch {
    // Not a URL: fall through to the control domain.
  }
  const domain = env[CONTROL_DOMAIN_ENV]?.trim() || DEFAULT_CONTROL_DOMAIN;
  return `https://${domain}/account`;
}

/** A thrown value as a class label (plus a BillingError kind), never a message (ADR-0024 decision 2). */
function errorLabel(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  const name = /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(err.name) ? err.name : "Error";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" && /^[a-z_]{1,40}$/.test(kind) ? `${name}.${kind}` : name;
}
