import {
  GbpError,
  httpGbpManagerProvider,
  httpGbpProvider,
  managerAccessToken,
  managerInviteEmail,
  readManagerAccount,
} from "@/lib/providers/gbp";
import type { ManagerAdapters } from "./manager";
import type { GbpStore } from "./store";

/**
 * Production wiring for the Business Profile manager model. Nothing here runs
 * while `GBP_ENABLED` is false: the entry points in `manager.ts` check the
 * flag before they call `liveManagerAdapters`, and the one flag-off entry
 * point (disconnect) calls it only for an accepted relationship, which cannot
 * exist while the flag is off.
 *
 * The credential is CustomerReady's own manager account: its numeric id in
 * `GBP_MANAGER_ACCOUNT_ID`, its refresh token in `GBP_MANAGER_REFRESH_TOKEN`
 * (an environment secret, never in the repo), and the OAuth client in
 * `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`. No owner token is
 * read or stored anywhere.
 */

/**
 * The app's Business Profile store. Null until the postgres adapter lands:
 * it waits on migrations 0046 and 0051 being approved and applied, and on the
 * compliance officer's re-review of the store (condition 9 on PR #147). With
 * no store the /account section shows its unavailable line and /ops shows no
 * rows; `profileManagerAccessOf` answers false.
 */
export function appGbpStore(): GbpStore | null {
  return null;
}

/** The address the owner invites, or null while it is not configured. Read from the environment only. */
export function appManagerInviteEmail(): string | null {
  return managerInviteEmail(process.env);
}

/** The live adapters, both calling as CustomerReady's manager account. */
export function liveManagerAdapters(env: Readonly<Record<string, string | undefined>> = process.env): ManagerAdapters {
  const managerAccountId = readManagerAccount(env);
  const clientId = (env.GOOGLE_OAUTH_CLIENT_ID ?? "").trim();
  const clientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) throw new GbpError("invalid_request", "GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must be set");
  let cached: { token: string; until: number } | null = null;
  const accessToken = async () => {
    if (cached && cached.until > Date.now()) return cached.token;
    const token = await managerAccessToken({ clientId, clientSecret }, env);
    cached = { token, until: Date.now() + 50 * 60_000 };
    return token;
  };
  return { manager: httpGbpManagerProvider({ managerAccountId, accessToken }), gbp: httpGbpProvider({ accessToken }) };
}
