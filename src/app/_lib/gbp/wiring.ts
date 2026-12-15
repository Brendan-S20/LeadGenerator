import {
  GbpError,
  httpGbpManagerProvider,
  httpGbpProvider,
  managerAccessToken,
  managerInviteEmail,
  readManagerAccount,
} from "@/lib/providers/gbp";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { ManagerAdapters } from "./manager";
import type { GbpStore } from "./store";
import { postgresGbpStore } from "./store-postgres";
import { guardTestWrites } from "./test-write-guard";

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
 * The app's Business Profile store: `postgresGbpStore` over the shared
 * adapter in postgres mode (0046 and 0051 are applied; 0062 adds the two
 * transactions), null in files mode or when the `Db` in hand is not the
 * adapter (the fake, a test stub). Never throws: a misconfigured backend
 * reads as no store, so the /account section shows its unavailable line,
 * /ops shows no rows and `profileManagerAccessOf` answers false. The store
 * itself is not behind the flag: every entry point refuses first, and a
 * disconnect is never behind the flag (INV-5).
 */
export function appGbpStore(): GbpStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresGbpStore(helpers) : null;
  } catch {
    return null;
  }
}

/** The address the owner invites, or null while it is not configured. Read from the environment only. */
export function appManagerInviteEmail(): string | null {
  return managerInviteEmail(process.env);
}

/**
 * The live adapters, both calling as CustomerReady's manager account. This is
 * the only place the app builds them, so the test guard covers every write to
 * a profile: nothing but a pinned test value while `GBP_ENABLED` is false.
 */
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
  return { manager: httpGbpManagerProvider({ managerAccountId, accessToken }), gbp: guardTestWrites(httpGbpProvider({ accessToken })) };
}
