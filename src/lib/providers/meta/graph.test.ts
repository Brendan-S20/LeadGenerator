import { describe, expect, it } from "vitest";
import { MetaError, kindForGraphError } from "./errors";
import { fakeMetaProvider } from "./fake";
import { httpMetaProvider } from "./graph";
import { APP, LONG_TOKEN, PAGE_TOKEN, REDIRECT, USER_TOKEN, mockFetch, pagesBody, permissionsBody, type Route } from "./mock-meta";
import { META_REQUESTED_PERMISSIONS, META_REVIEWED_PERMISSIONS, metaLoginUrl, readMetaAppConfig } from "./oauth";
import { openPageToken, readSocialTokenKey, sealPageToken } from "./token-seal";

/**
 * The Meta adapter against a mocked Graph API (issue #179). No test reaches
 * Meta: `fetchImpl` is the mock, and the fake is checked to behave the same
 * way on the paths the app relies on.
 */

const STATE = "state-0123456789abcdef";
const fails = (kind: MetaError["kind"]) => (e: unknown) => e instanceof MetaError && e.kind === kind;

function provider(routes: Route[]) {
  const { fetchImpl, calls } = mockFetch(routes);
  return { meta: httpMetaProvider({ config: APP, fetchImpl, now: () => new Date("2026-11-11T12:00:00Z") }), calls };
}

describe("the login dialog", () => {
  it("asks for exactly the five permissions, with the state and the callback, and nothing else", () => {
    const url = new URL(metaLoginUrl(APP, { redirectUri: REDIRECT, state: STATE }));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v21.0/dialog/oauth");
    expect(url.searchParams.get("client_id")).toBe(APP.appId);
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(url.searchParams.get("state")).toBe(STATE);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")!.split(",")).toEqual(["pages_show_list", "pages_manage_posts", "pages_read_engagement", "instagram_basic", "instagram_content_publish"]);
    expect(url.searchParams.has("config_id")).toBe(false);
    expect(url.toString()).not.toContain(APP.appSecret);
  });

  it("with a Login for Business configuration, sends config_id and no scope", () => {
    const url = new URL(metaLoginUrl({ ...APP, configId: "9988776655" }, { redirectUri: REDIRECT, state: STATE }));
    expect(url.searchParams.get("config_id")).toBe("9988776655");
    expect(url.searchParams.has("scope")).toBe(false);
  });

  it("refuses a short state, an http callback and a callback with a query", () => {
    expect(() => metaLoginUrl(APP, { redirectUri: REDIRECT, state: "short" })).toThrow(/state/);
    expect(() => metaLoginUrl(APP, { redirectUri: "http://customerready.app/account/social/callback", state: STATE })).toThrow(/https/);
    expect(() => metaLoginUrl(APP, { redirectUri: `${REDIRECT}?x=1`, state: STATE })).toThrow(/query/);
    expect(metaLoginUrl(APP, { redirectUri: "http://localhost:3000/account/social/callback", state: STATE })).toContain("localhost");
  });

  it("the four reviewed permissions are a subset of what is requested", () => {
    for (const p of META_REVIEWED_PERMISSIONS) expect(META_REQUESTED_PERMISSIONS).toContain(p);
    expect(META_REQUESTED_PERMISSIONS).toHaveLength(5);
  });

  it("reads the app from the environment, naming only the variable when one is missing", () => {
    expect(readMetaAppConfig({})).toBeNull();
    expect(readMetaAppConfig({ META_APP_ID: "1681049443552293", META_APP_SECRET: "s" })).toEqual({ appId: "1681049443552293", appSecret: "s", configId: null });
    expect(() => readMetaAppConfig({ META_APP_ID: "1681049443552293" })).toThrow(/META_APP_SECRET is not set$/);
    expect(() => readMetaAppConfig({ META_APP_ID: "abc", META_APP_SECRET: "s" })).toThrow(/META_APP_ID/);
    expect(httpMetaProvider({ config: null }).loginUrl({ redirectUri: REDIRECT, state: STATE })).toBeNull();
  });
});

describe("the code exchange and the long-lived token", () => {
  it("exchanges the code, then extends it, with the app secret in the request and never in an error", async () => {
    const { meta, calls } = provider([
      (c) => (c.url.includes("/oauth/access_token") && c.url.includes("code=code-abc") ? { status: 200, body: { access_token: USER_TOKEN, token_type: "bearer", expires_in: 5000 } } : undefined),
      (c) => (c.url.includes("fb_exchange_token=") ? { status: 200, body: { access_token: LONG_TOKEN, token_type: "bearer", expires_in: 5183944 } } : undefined),
    ]);
    const short = await meta.exchangeLoginCode("code-abc", REDIRECT);
    expect(short).toEqual({ userToken: USER_TOKEN, expiresAt: new Date("2026-11-11T13:23:20Z") });
    const u = new URL(calls[0]!.url);
    expect(u.searchParams.get("client_id")).toBe(APP.appId);
    expect(u.searchParams.get("client_secret")).toBe(APP.appSecret);
    expect(u.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(calls[0]!.headers.authorization).toBeUndefined();
    const long = await meta.extendUserToken(USER_TOKEN);
    expect(long.userToken).toBe(LONG_TOKEN);
    expect(new URL(calls[1]!.url).searchParams.get("fb_exchange_token")).toBe(USER_TOKEN);
  });

  it("refuses a malformed code before any request, and an exchange Meta rejects is unauthorized without quoting anything", async () => {
    const { meta, calls } = provider([() => ({ status: 400, body: { error: { message: `Invalid verification code format. ${USER_TOKEN}`, code: 100 } } })]);
    await expect(meta.exchangeLoginCode("", REDIRECT)).rejects.toSatisfy(fails("invalid_request"));
    await expect(meta.exchangeLoginCode("has space", REDIRECT)).rejects.toSatisfy(fails("invalid_request"));
    expect(calls).toHaveLength(0);
    const err = await meta.exchangeLoginCode("code-bad", REDIRECT).catch((e: unknown) => e);
    expect(fails("invalid_request")(err)).toBe(true);
    expect(String((err as Error).message)).not.toContain(USER_TOKEN);
    expect(String((err as Error).message)).not.toContain(APP.appSecret);
  });
});

describe("permissions, Pages and the token check", () => {
  it("lists granted permissions only, sending the user token as a bearer header", async () => {
    const { meta, calls } = provider([(c) => (c.url.endsWith("/me/permissions") ? { status: 200, body: permissionsBody(["pages_show_list", "pages_manage_posts"], ["instagram_basic"]) } : undefined)]);
    expect(await meta.grantedPermissions(LONG_TOKEN)).toEqual(["pages_show_list", "pages_manage_posts"]);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${LONG_TOKEN}`);
    expect(calls[0]!.url).not.toContain(LONG_TOKEN);
  });

  it("lists the Pages with their tokens and linked Instagram accounts", async () => {
    const { meta, calls } = provider([(c) => (c.url.includes("/me/accounts?") ? { status: 200, body: pagesBody() } : undefined)]);
    const pages = await meta.listPages(LONG_TOKEN);
    expect(pages).toEqual([
      { pageId: "100200300400500", name: "Woodward Plumbing", pageToken: PAGE_TOKEN, instagram: { id: "17841400000000001", username: "woodwardplumbing" } },
      { pageId: "100200300400501", name: "Woodward Plumbing Northside", pageToken: "EAApageTokenForPage2", instagram: null },
    ]);
    expect(decodeURIComponent(calls[0]!.url)).toContain("fields=id,name,access_token,instagram_business_account{id,username}");
  });

  it("a Page body of an unexpected shape is bad_response, never a partial list", async () => {
    const { meta } = provider([() => ({ status: 200, body: { data: [{ id: "not-numeric", name: "x", access_token: "t" }] } })]);
    await expect(meta.listPages(LONG_TOKEN)).rejects.toSatisfy(fails("bad_response"));
  });

  it("a working Page token resolves; code 190 is unauthorized, the reconnect signal", async () => {
    const { meta } = provider([
      (c) => (c.url.endsWith("/100200300400500?fields=id") && c.headers.authorization === `Bearer ${PAGE_TOKEN}` ? { status: 200, body: { id: "100200300400500" } } : undefined),
      () => ({ status: 400, body: { error: { message: "Error validating access token: The session has been invalidated", type: "OAuthException", code: 190, error_subcode: 460 } } }),
    ]);
    await expect(meta.checkPageToken(PAGE_TOKEN, "100200300400500")).resolves.toBeUndefined();
    await expect(meta.checkPageToken("EAAstale", "100200300400500")).rejects.toSatisfy(fails("unauthorized"));
    await expect(meta.checkPageToken(PAGE_TOKEN, "abc")).rejects.toSatisfy(fails("invalid_request"));
  });

  it.each([
    [400, 190, "unauthorized"],
    [400, 10, "unauthorized"],
    [400, 200, "unauthorized"],
    [400, 4, "rate_limited"],
    [400, 1, "unavailable"],
    [403, undefined, "unauthorized"],
    [404, undefined, "not_found"],
    [429, undefined, "rate_limited"],
    [503, undefined, "unavailable"],
    [400, 100, "invalid_request"],
  ] as const)("HTTP %i code %s is %s", (status, code, kind) => {
    expect(kindForGraphError(status, code)).toBe(kind);
  });

  it("a network failure is unavailable", async () => {
    const meta = httpMetaProvider({
      config: APP,
      fetchImpl: (async () => {
        throw new Error("ECONNRESET");
      }) as typeof fetch,
    });
    await expect(meta.grantedPermissions(LONG_TOKEN)).rejects.toSatisfy(fails("unavailable"));
  });
});

describe("the fake behaves like the mocked live adapter on the app's paths", () => {
  it("issues tokens, lists pages, and a revoked Page fails its token check with unauthorized", async () => {
    const meta = fakeMetaProvider({ pages: [{ pageId: "1", name: "A", instagram: { id: "9", username: "a_ig" } }] });
    const short = await meta.exchangeLoginCode("code-1", REDIRECT);
    const long = await meta.extendUserToken(short.userToken);
    expect(await meta.grantedPermissions(long.userToken)).toEqual([...META_REQUESTED_PERMISSIONS]);
    const [page] = await meta.listPages(long.userToken);
    await expect(meta.checkPageToken(page!.pageToken, "1")).resolves.toBeUndefined();
    meta.revokePage("1");
    await expect(meta.checkPageToken(page!.pageToken, "1")).rejects.toSatisfy(fails("unauthorized"));
    await expect(meta.exchangeLoginCode("not-a-code", REDIRECT)).rejects.toSatisfy(fails("invalid_request"));
    expect(meta.loginUrl({ redirectUri: REDIRECT, state: STATE })).toContain("facebook.com");
  });
});

describe("Page tokens at rest", () => {
  const KEY = Buffer.alloc(32, 7);

  it("round-trips under the key, and a different key does not open it", () => {
    const sealed = sealPageToken(PAGE_TOKEN, KEY);
    expect(sealed.toString("latin1")).not.toContain(PAGE_TOKEN);
    expect(openPageToken(sealed, KEY)).toBe(PAGE_TOKEN);
    expect(() => openPageToken(sealed, Buffer.alloc(32, 8))).toThrow(MetaError);
    expect(() => sealPageToken("", KEY)).toThrow(/empty/);
  });

  it("reads its own key, null when unset, and refuses a short one", () => {
    expect(readSocialTokenKey({})).toBeNull();
    expect(readSocialTokenKey({ SOCIAL_TOKEN_ENCRYPTION_KEY: "ab".repeat(32) })).toEqual(Buffer.from("ab".repeat(32), "hex"));
    expect(() => readSocialTokenKey({ SOCIAL_TOKEN_ENCRYPTION_KEY: "tooshort" })).toThrow(/SOCIAL_TOKEN_ENCRYPTION_KEY/);
    expect(readSocialTokenKey({ GBP_TOKEN_ENCRYPTION_KEY: "ab".repeat(32) })).toBeNull();
  });
});
