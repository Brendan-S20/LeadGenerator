import { disconnectManager, type ManagerDisconnectResult } from "./manager";
import type { GbpStore, ManagerInviteState } from "./store";
import { appGbpStore } from "./wiring";

/**
 * Issue #64: the Business Profile connection ends with the subscription.
 * Called by the billing handler once a `subscription.canceled` event is
 * saved (the account page's cancel at period end and Stripe's webhook both
 * arrive there). It runs `disconnectManager`, which is not behind the flag
 * (INV-5: an owner, or the end of their plan, always takes access back):
 * our side first (the `profile_info` and `site_reviews` grants revoked, every
 * live connection revoked, its cached reviews and snapshot dropped at once,
 * compliance finding 10 and INV-6), then our manager account is removed from
 * the location. A failed removal stays `remove_failed` for
 * `retryManagerRemovals` and /ops, against INV-5's seven business days.
 *
 * Never throws: the cancel is already saved, and a failure here must not make
 * Stripe retry a cancel that landed. The outcome is logged with identifiers
 * only. While `GBP_ENABLED` is false no connection can exist, so this answers
 * `not_connected` (or `no_store`) without writing and without a Google call.
 */

export type CancelDisconnectOutcome =
  | { readonly status: "no_store" }
  | { readonly status: "not_connected" }
  | { readonly status: "disconnected"; readonly state: ManagerInviteState; readonly googleAnswered: boolean }
  | { readonly status: "failed" };

export interface CancelDisconnectLog {
  readonly event: "gbp.cancel.disconnected" | "gbp.cancel.disconnect_failed";
  readonly tenantSlug: string;
  readonly state?: string;
  readonly googleAnswered?: boolean;
}

export interface CancelDisconnectDeps {
  /** The app store; null means nothing to disconnect (files mode, or no adapter). */
  readonly store: GbpStore | null;
  /** The disconnect itself. Tests pass one bound to their fakes. */
  readonly disconnect?: (tenantSlug: string, deps: { store: GbpStore }) => Promise<ManagerDisconnectResult>;
  readonly log?: (event: CancelDisconnectLog) => void;
}

export function defaultCancelDisconnectDeps(): CancelDisconnectDeps {
  return { store: appGbpStore() };
}

function defaultLog(event: CancelDisconnectLog): void {
  console.warn(JSON.stringify(event));
}

export async function disconnectOnCancel(tenantSlug: string, deps: CancelDisconnectDeps = defaultCancelDisconnectDeps()): Promise<CancelDisconnectOutcome> {
  if (!deps.store) return { status: "no_store" };
  const log = (event: CancelDisconnectLog) => {
    try {
      (deps.log ?? defaultLog)(event);
    } catch {
      // A failing logger never changes an outcome.
    }
  };
  let result: ManagerDisconnectResult;
  try {
    result = await (deps.disconnect ?? disconnectManager)(tenantSlug, { store: deps.store });
  } catch {
    log({ event: "gbp.cancel.disconnect_failed", tenantSlug });
    return { status: "failed" };
  }
  if (!result.ok) return { status: "not_connected" };
  log({ event: "gbp.cancel.disconnected", tenantSlug, state: result.state, googleAnswered: result.googleAnswered });
  return { status: "disconnected", state: result.state, googleAnswered: result.googleAnswered };
}
