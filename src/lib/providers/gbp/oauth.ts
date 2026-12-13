import { z } from "zod";
import { GbpError, kindForStatus } from "./errors";

/**
 * Google OAuth for the Business Profile adapter (issue #64).
 *
 * Since the manager model (finding 4 on PR #147, INV-5), no application code
 * runs an owner through this flow: an owner's token carries owner powers over
 * every location they manage, and we never hold one. `refreshAccessToken` is
 * used for CustomerReady's own manager account (`managerAccessToken`); the
 * code exchange is kept for setting up that account's refresh token by hand.
 * `owner-token-guard.test.ts` fails if an application file calls the rest.
 *
 * One scope, `business.manage`, which every Business Profile API needs.
 * `access_type=offline` and `prompt=consent` so Google returns a refresh token
 * on every connect, including a reconnect after a disconnect. The `state`
 * value is the caller's (a signed, single-use value bound to the account); this
 * module only carries it.
 *
 * Every call takes `fetchImpl`, so the tests run against a mock and no test
 * reaches Google.
 */

export const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** How long one token or revoke call may take, body included, before it counts as unavailable (#656). */
export const TOKEN_TIMEOUT_MS = 15_000;

export interface GbpOAuthConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Our callback, an absolute https URL registered on the consent screen. */
  readonly redirectUri: string;
}

/** Reads `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`. Throws, naming only the variable, when either is missing. */
export function readOAuthConfig(redirectUri: string, env: Readonly<Record<string, string | undefined>> = process.env): GbpOAuthConfig {
  const clientId = (env.GOOGLE_OAUTH_CLIENT_ID ?? "").trim();
  const clientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET ?? "").trim();
  if (!clientId) throw new GbpError("invalid_request", "GOOGLE_OAUTH_CLIENT_ID is not set");
  if (!clientSecret) throw new GbpError("invalid_request", "GOOGLE_OAUTH_CLIENT_SECRET is not set");
  return { clientId, clientSecret, redirectUri: checkRedirect(redirectUri) };
}

function checkRedirect(uri: string): string {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new GbpError("invalid_request", "redirectUri must be an absolute URL");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new GbpError("invalid_request", "redirectUri must be https");
  }
  return url.toString();
}

export function authorizationUrl(config: GbpOAuthConfig, state: string): string {
  if (!/^[A-Za-z0-9._~-]{16,512}$/.test(state)) throw new GbpError("invalid_request", "state must be 16 to 512 URL-safe characters");
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GBP_SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", state);
  return url.toString();
}

const TokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().default(""),
  token_type: z.string(),
});

export interface GbpTokens {
  readonly accessToken: string;
  readonly expiresAt: Date;
  /** Present on the code exchange. A refresh grant does not return a new one. */
  readonly refreshToken?: string;
  readonly scope: string;
}

interface CallOptions {
  readonly fetchImpl?: typeof fetch;
  /** Tests only. Falls back to `TOKEN_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

async function postForm(url: string, body: Record<string, string>, opts: CallOptions): Promise<unknown> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? TOKEN_TIMEOUT_MS);
  const late = () => new GbpError("unavailable", "Google's token endpoint did not answer in time");
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      signal,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });
  } catch {
    if (signal.aborted) throw late();
    throw new GbpError("unavailable", "Google's token endpoint did not answer");
  }
  if (!response.ok) {
    // `invalid_grant` on a refresh means the owner revoked access at Google: treat as unauthorized.
    const status = response.status === 400 ? 401 : response.status;
    throw new GbpError(kindForStatus(status), `Google's token endpoint answered ${response.status}`, response.status);
  }
  return response.json().catch(() => {
    if (signal.aborted) throw late();
    return null;
  });
}

function readTokens(raw: unknown, now: Date): GbpTokens {
  const parsed = TokenResponse.safeParse(raw);
  if (!parsed.success) throw new GbpError("bad_response", "token response did not match the expected shape");
  const t = parsed.data;
  return {
    accessToken: t.access_token,
    expiresAt: new Date(now.getTime() + t.expires_in * 1000),
    ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}),
    scope: t.scope,
  };
}

/**
 * The callback's code for tokens. Refuses a grant without `business.manage` or
 * without a refresh token, since a connection that cannot refresh dies in an
 * hour and the owner would not know why.
 */
export async function exchangeCode(
  config: GbpOAuthConfig,
  code: string,
  opts: CallOptions & { now?: Date } = {},
): Promise<GbpTokens & { refreshToken: string }> {
  if (!code || code.length > 2048) throw new GbpError("invalid_request", "code is missing or too long");
  const raw = await postForm(GOOGLE_TOKEN_URL, {
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
  }, opts);
  const tokens = readTokens(raw, opts.now ?? new Date());
  if (!tokens.scope.split(/\s+/).includes(GBP_SCOPE)) {
    throw new GbpError("unauthorized", "the owner did not grant the business.manage scope");
  }
  if (!tokens.refreshToken) throw new GbpError("bad_response", "Google returned no refresh token");
  return { ...tokens, refreshToken: tokens.refreshToken };
}

export async function refreshAccessToken(
  config: Pick<GbpOAuthConfig, "clientId" | "clientSecret">,
  refreshToken: string,
  opts: CallOptions & { now?: Date } = {},
): Promise<GbpTokens> {
  if (!refreshToken) throw new GbpError("invalid_request", "refresh token is missing");
  const raw = await postForm(GOOGLE_TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
  }, opts);
  return readTokens(raw, opts.now ?? new Date());
}

/**
 * Revokes the grant at Google. Google answers 400 for a token it already
 * considers revoked; that is success for a disconnect, so it resolves.
 */
export async function revokeToken(token: string, opts: CallOptions = {}): Promise<{ alreadyRevoked: boolean }> {
  if (!token) throw new GbpError("invalid_request", "token is missing");
  const signal = AbortSignal.timeout(opts.timeoutMs ?? TOKEN_TIMEOUT_MS);
  let response: Response;
  try {
    response = await (opts.fetchImpl ?? fetch)(GOOGLE_REVOKE_URL, {
      method: "POST",
      signal,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    if (signal.aborted) throw new GbpError("unavailable", "Google's revoke endpoint did not answer in time");
    throw new GbpError("unavailable", "Google's revoke endpoint did not answer");
  }
  if (response.ok) return { alreadyRevoked: false };
  if (response.status === 400) return { alreadyRevoked: true };
  throw new GbpError(kindForStatus(response.status), `Google's revoke endpoint answered ${response.status}`, response.status);
}
