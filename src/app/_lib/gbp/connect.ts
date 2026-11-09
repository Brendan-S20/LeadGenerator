import {
  GbpError,
  decryptToken,
  encryptToken,
  exchangeCode,
  httpGbpProvider,
  refreshAccessToken,
  revokeToken,
  type GbpOAuthConfig,
} from "@/lib/providers/gbp";
import type { GbpLocationRef, GbpProvider } from "@/lib/providers/types";
import { CONSENT_COPY_STATUS, GBP_CONNECT_CLASSES, GBP_CONSENT_WORDING, type GbpConnectClass } from "./consent";
import { GBP_ENABLED } from "./flag";
import type { GbpConnection, GbpStore } from "./store";

/**
 * Connect and disconnect (issue #64). The /account routes that call these are
 * not built yet; these are the server steps they will call, with every
 * dependency passed in so the tests drive them against a mocked Google.
 */

export interface ConnectDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly oauth: GbpOAuthConfig;
  /**
   * The adapter for one access token, used to check the connected location
   * is one this token can reach. Defaults to the live adapter; tests pass a fake.
   */
  readonly gbpFor?: (accessToken: string) => GbpProvider;
  readonly tokenKey: Buffer;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
  /** Where a refused connect is recorded. Identifiers only, never a token or code. Defaults to `defaultConnectLog`. */
  readonly log?: (event: ConnectRefusalLog) => void;
}

export type ConnectRefusal =
  | "disabled"
  | "copy_not_approved"
  | "google_refused"
  | "already_connected"
  | "location_taken"
  | "location_not_accessible"
  | "account_not_accessible"
  | "account_mismatch";

export type ConnectResult = { ok: true; connection: GbpConnection; grantIds: string[] } | { ok: false; reason: ConnectRefusal };

/**
 * One refused connect after Google issued a token. `revoked` says whether the
 * best-effort revoke at Google answered: false means a token may still be live
 * at Google until it expires or the owner removes the app, and ops should know.
 */
export interface ConnectRefusalLog {
  readonly event: "gbp.connect.refused";
  readonly tenantSlug: string;
  readonly accountId: string;
  readonly locationId: string;
  readonly reason: ConnectRefusal;
  readonly revoked: boolean;
}

export function defaultConnectLog(event: ConnectRefusalLog): void {
  console.warn(JSON.stringify(event));
}

/**
 * The callback step: exchange the code, encrypt the refresh token, record one
 * consent grant for each class the owner ticked, with the exact words shown,
 * then save the connection. Grants are written first. Each class is its own
 * unticked toggle (INV-1, compliance finding 3 on PR #147): nothing is granted
 * by connecting alone, and a connect with no class ticked records no grant.
 *
 * `allowDraftCopy` exists for the tests only: while the consent wording is a
 * draft, a real connect refuses, because a grant's evidence must be words the
 * compliance officer approved.
 */
export async function finishConnect(
  args: {
    tenantSlug: string;
    grantedBy: string;
    code: string;
    ref: GbpLocationRef;
    /** The classes the owner ticked on the connect screen. */
    classes: readonly GbpConnectClass[];
    allowDraftCopy?: boolean;
  },
  deps: ConnectDeps,
): Promise<ConnectResult> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { ok: false, reason: "disabled" };
  if (CONSENT_COPY_STATUS !== ("approved" as string) && !args.allowDraftCopy) return { ok: false, reason: "copy_not_approved" };
  const now = deps.now?.() ?? new Date();
  // One live connection per Google location across every tenant (0046,
  // keeper review item 1). Checked before any call to Google.
  const holder = await deps.store.liveConnectionForLocation(args.ref.locationId);
  if (holder) return { ok: false, reason: holder.tenantSlug === args.tenantSlug ? "already_connected" : "location_taken" };

  let tokens;
  try {
    tokens = await exchangeCode(deps.oauth, args.code, { fetchImpl: deps.fetchImpl, now });
  } catch (e) {
    if (e instanceof GbpError) return { ok: false, reason: "google_refused" };
    throw e;
  }

  // Keeper item 5 (PR #147) and its follow-up: the location and the account the
  // caller names must both be ones this token can reach, read with the token
  // just issued, and the location must be filed under that account. A grant
  // covers every location the signing user manages, so the ref is never trusted
  // from the request alone. On refusal nothing is stored, no grant is written,
  // and the token Google just issued is revoked, best effort, and logged.
  const issued = tokens;
  const refuse = async (reason: ConnectRefusal): Promise<ConnectResult> => {
    let revoked = false;
    try {
      await revokeToken(issued.refreshToken, { fetchImpl: deps.fetchImpl });
      revoked = true;
    } catch {
      // Best effort: the refusal stands either way, and the log says so.
    }
    try {
      (deps.log ?? defaultConnectLog)({
        event: "gbp.connect.refused",
        tenantSlug: args.tenantSlug,
        accountId: args.ref.accountId,
        locationId: args.ref.locationId,
        reason,
        revoked,
      });
    } catch {
      // A failing logger never turns a refusal into a crash.
    }
    return { ok: false, reason };
  };
  const refusable = (e: unknown) => e instanceof GbpError && (e.kind === "not_found" || e.kind === "unauthorized" || e.kind === "invalid_request");

  const gbp = (deps.gbpFor ?? ((token: string) => httpGbpProvider({ accessToken: async () => token, fetchImpl: deps.fetchImpl })))(issued.accessToken);
  try {
    await gbp.getLocation(args.ref);
  } catch (e) {
    if (refusable(e)) return refuse("location_not_accessible");
    throw e;
  }
  let held: boolean;
  try {
    held = await gbp.accountHoldsLocation(args.ref);
  } catch (e) {
    if (refusable(e)) return refuse("account_not_accessible");
    throw e;
  }
  if (!held) return refuse("account_mismatch");

  const grantIds: string[] = [];
  const ticked = GBP_CONNECT_CLASSES.filter((cls) => args.classes.includes(cls));
  for (const cls of ticked) {
    const g = await deps.store.grant({
      tenantSlug: args.tenantSlug,
      class: cls,
      grantedBy: args.grantedBy,
      grantedAt: now,
      method: "portal_toggle",
      evidence: GBP_CONSENT_WORDING[cls],
    });
    grantIds.push(g.id);
  }
  const connection = await deps.store.saveConnection({
    tenantSlug: args.tenantSlug,
    ref: args.ref,
    refreshTokenEnc: encryptToken(tokens.refreshToken, deps.tokenKey),
    scope: tokens.scope,
    grantedAt: now,
  });
  return { ok: true, connection, grantIds };
}

/** An access token for one live connection. Refuses a revoked one. */
export async function accessTokenFor(connection: GbpConnection, deps: Pick<ConnectDeps, "oauth" | "tokenKey" | "fetchImpl" | "now">): Promise<string> {
  if (connection.revokedAt) throw new GbpError("unauthorized", "this connection is revoked");
  const refresh = decryptToken(connection.refreshTokenEnc, deps.tokenKey);
  const tokens = await refreshAccessToken(deps.oauth, refresh, { fetchImpl: deps.fetchImpl, now: deps.now?.() });
  return tokens.accessToken;
}

export type DisconnectResult = { ok: true; revoked: number; googleAnswered: boolean } | { ok: false; reason: "not_connected" };

/**
 * Disconnect: revoke every grant this connection relied on and mark every
 * live connection revoked, then ask Google to revoke the token. Our side is
 * written first, so a Google outage never leaves us able to write; a failed
 * revoke at Google is reported (`googleAnswered: false`) for ops to retry.
 * Not behind the flag: an owner can always take access back (INV-5).
 */
export async function disconnect(tenantSlug: string, deps: Omit<ConnectDeps, "oauth" | "enabled">): Promise<DisconnectResult> {
  const now = deps.now?.() ?? new Date();
  const live = (await deps.store.connections(tenantSlug)).filter((c) => !c.revokedAt);
  if (live.length === 0) return { ok: false, reason: "not_connected" };
  await deps.store.revokeGrants(tenantSlug, GBP_CONNECT_CLASSES, now);
  for (const c of live) await deps.store.revokeConnection(c.id, now);
  let googleAnswered = true;
  for (const c of live) {
    try {
      await revokeToken(decryptToken(c.refreshTokenEnc, deps.tokenKey), { fetchImpl: deps.fetchImpl });
    } catch {
      googleAnswered = false;
    }
  }
  return { ok: true, revoked: live.length, googleAnswered };
}
