import { describe, expect, it } from "vitest";
import { GBP_SCOPE, authorizationUrl, exchangeCode, readOAuthConfig, refreshAccessToken, revokeToken } from "./oauth";
import { isGbpError } from "./errors";
import { mockFetch } from "./mock-google";

const env = { GOOGLE_OAUTH_CLIENT_ID: "client-id.apps.googleusercontent.test", GOOGLE_OAUTH_CLIENT_SECRET: "test-only-secret" };
const config = readOAuthConfig("https://customerready.app/api/gbp/callback", env);
const STATE = "s".repeat(32);
const NOW = new Date("2026-11-09T12:00:00Z");

describe("Business Profile OAuth (issue #64), mocked Google", () => {
  it("asks for business.manage only, offline, with a fresh consent prompt", () => {
    const url = new URL(authorizationUrl(config, STATE));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe(GBP_SCOPE);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe(STATE);
    expect(url.toString()).not.toContain("test-only-secret");
  });

  it("refuses missing client settings, an http callback and a weak state", () => {
    expect(() => readOAuthConfig("https://x.test/cb", {})).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    expect(() => readOAuthConfig("http://customerready.app/cb", env)).toThrow(/https/);
    expect(() => authorizationUrl(config, "short")).toThrow(/state/);
  });

  it("exchanges a code and returns a refresh token and expiry", async () => {
    const { fetchImpl, calls } = mockFetch([() => ({ status: 200, body: { access_token: "ya29.a", expires_in: 3599, refresh_token: "1//r", scope: GBP_SCOPE, token_type: "Bearer" } })]);
    const t = await exchangeCode(config, "4/code", { fetchImpl, now: NOW });
    expect(t.refreshToken).toBe("1//r");
    expect(t.expiresAt.toISOString()).toBe("2026-11-09T12:59:59.000Z");
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("redirect_uri")).toBe("https://customerready.app/api/gbp/callback");
  });

  it("refuses a grant without business.manage, and one without a refresh token", async () => {
    const noScope = mockFetch([() => ({ status: 200, body: { access_token: "a", expires_in: 3599, refresh_token: "r", scope: "openid", token_type: "Bearer" } })]);
    await expect(exchangeCode(config, "c", noScope)).rejects.toSatisfy((e) => isGbpError(e) && e.kind === "unauthorized");
    const noRefresh = mockFetch([() => ({ status: 200, body: { access_token: "a", expires_in: 3599, scope: GBP_SCOPE, token_type: "Bearer" } })]);
    await expect(exchangeCode(config, "c", noRefresh)).rejects.toSatisfy((e) => isGbpError(e) && e.kind === "bad_response");
  });

  it("treats invalid_grant on refresh as unauthorized: the owner revoked us at Google", async () => {
    const { fetchImpl } = mockFetch([() => ({ status: 400, body: { error: "invalid_grant" } })]);
    await expect(refreshAccessToken(config, "1//r", { fetchImpl })).rejects.toSatisfy((e) => isGbpError(e) && e.kind === "unauthorized");
  });

  it("revokes, and counts an already revoked token as done", async () => {
    const ok = mockFetch([() => ({ status: 200 })]);
    expect(await revokeToken("1//r", ok)).toEqual({ alreadyRevoked: false });
    expect(new URLSearchParams(ok.calls[0]!.body).get("token")).toBe("1//r");
    const gone = mockFetch([() => ({ status: 400, body: { error: "invalid_token" } })]);
    expect(await revokeToken("1//r", gone)).toEqual({ alreadyRevoked: true });
    const down = mockFetch([() => ({ status: 503 })]);
    await expect(revokeToken("1//r", down)).rejects.toSatisfy((e) => isGbpError(e) && e.kind === "unavailable");
  });

  // #656: a Google that never answers, or answers headers and then stalls.
  const aborted = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const silent = ((_: unknown, init: RequestInit) => aborted(init.signal!)) as typeof fetch;
  const stalledBody = (async (_: unknown, init: RequestInit) => ({ ok: true, status: 200, json: () => aborted(init.signal!) })) as unknown as typeof fetch;
  const timedOut = (e: unknown) => isGbpError(e) && e.kind === "unavailable" && /did not answer in time/.test(e.message);

  it.each([
    ["no answer", silent],
    ["a stalled body", stalledBody],
  ])("gives up on a token call with %s", { timeout: 2000 }, async (_, fetchImpl) => {
    await expect(refreshAccessToken(config, "1//r", { fetchImpl, timeoutMs: 20 })).rejects.toSatisfy(timedOut);
    await expect(exchangeCode(config, "c", { fetchImpl, timeoutMs: 20 })).rejects.toSatisfy(timedOut);
  });

  it("gives up on a revoke call with no answer", { timeout: 2000 }, async () => {
    await expect(revokeToken("1//r", { fetchImpl: silent, timeoutMs: 20 })).rejects.toSatisfy(timedOut);
  });
});
