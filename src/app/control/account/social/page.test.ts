import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /account/social through the real page, actions and callback route
 * (issue #179), on the fake Meta: the flag hides everything; on, a test
 * Page and Instagram account connect and both show; a revoked token shows
 * "reconnect needed"; no token reaches the HTML, a redirect or a cookie.
 */

const state = vi.hoisted(() => ({ redirects: [] as string[], cookies: [] as Record<string, unknown>[], jar: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.jar.has(name) ? { name, value: state.jar.get(name)! } : undefined),
    set: (c: Record<string, unknown>) => {
      state.cookies.push(c);
      if (typeof c.name === "string" && typeof c.value === "string") state.jar.set(c.name, c.value);
    },
  }),
  headers: async () => new Headers({ host: "customerready.app" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    state.redirects.push(to);
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "woodward-plumbing", accountId: "acct_owner_session", email: "owner@fixture.test" }),
}));

const { default: SocialAccountsPage } = await import("./page");
const { chooseSocialPageAction, connectSocialAction, disconnectSocialAction } = await import("./actions");
const { GET } = await import("./callback/route");
const { SOCIAL_BUTTON, SOCIAL_HEADING, SOCIAL_MESSAGES, SOCIAL_STATUS_LABEL } = await import("@/app/_lib/social/copy");
const { SOCIAL_STATE_COOKIE } = await import("@/app/_lib/social/state");
const { setMetaProviderForTests, setSocialStoreForTests, setSocialTokenKeyForTests } = await import("@/app/_lib/social/wiring");
const { memorySocialStore } = await import("@/lib/providers/db/social-connections");
const { fakeMetaProvider, sealPageToken } = await import("@/lib/providers/meta");
const { NextRequest } = await import("next/server");

const PAGE = { pageId: "100200300400500", name: "Woodward Plumbing", instagram: { id: "17841400000000001", username: "woodwardplumbing" } };
const TOKEN_SHAPES = /EAA[A-Za-z0-9]+|code-[A-Za-z0-9-]+/;
let saved: string | undefined;
let meta = fakeMetaProvider({ pages: [PAGE] });

async function page(q: Record<string, string> = {}): Promise<string> {
  return renderToStaticMarkup(await SocialAccountsPage({ searchParams: Promise.resolve(q) })).replace(/&#x27;/g, "'");
}

/** The owner comes back from Facebook: the callback with the state the action set and a code the fake dialog would issue. */
/** `null` for the cookie or the sent state means "none", since an explicit `undefined` would take the default. */
async function callback(over: Record<string, string> = {}, cookie: string | null = state.jar.get(SOCIAL_STATE_COOKIE) ?? null, sent: string | null = state.jar.get(SOCIAL_STATE_COOKIE) ?? null) {
  const url = new URL("https://customerready.app/account/social/callback");
  const params = { code: "code-from-facebook", state: sent ?? "", ...over };
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const req = new NextRequest(url, { headers: { host: "customerready.app", ...(cookie ? { cookie: `${SOCIAL_STATE_COOKIE}=${cookie}` } : {}) } });
  const res = await GET(req);
  return { status: res.status, location: res.headers.get("location") ?? "", setCookie: res.headers.get("set-cookie") ?? "" };
}

beforeEach(() => {
  saved = process.env.SOCIAL_POSTING_LIVE;
  delete process.env.SOCIAL_POSTING_LIVE;
  state.redirects.length = 0;
  state.cookies.length = 0;
  state.jar.clear();
  meta = fakeMetaProvider({ pages: [PAGE] });
  setSocialStoreForTests(memorySocialStore());
  setMetaProviderForTests(meta);
  setSocialTokenKeyForTests(Buffer.alloc(32, 5));
});

afterEach(() => {
  if (saved === undefined) delete process.env.SOCIAL_POSTING_LIVE;
  else process.env.SOCIAL_POSTING_LIVE = saved;
  setSocialStoreForTests(undefined);
  setMetaProviderForTests(null);
  setSocialTokenKeyForTests(undefined);
});

describe("SOCIAL_POSTING_LIVE off: nothing serves, nothing is called", () => {
  for (const value of [undefined, "", "false", "TRUE", "1", "yes"]) {
    it(`/account/social with SOCIAL_POSTING_LIVE=${JSON.stringify(value)} is 404, and the callback is 404`, async () => {
      if (value !== undefined) process.env.SOCIAL_POSTING_LIVE = value;
      await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
      expect((await callback({ code: "code-x", state: "s" }, "s")).status).toBe(404);
      expect(meta.calls).toEqual([]);
    });
  }

  it("connect and choose redirect home without a read; disconnect still works", async () => {
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    const fd = new FormData();
    fd.set("choice", "6f1c2a4e-1d2b-4c3d-9e8f-0a1b2c3d4e5f");
    await expect(chooseSocialPageAction(fd)).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects).toEqual(["/account", "/account"]);
    expect(state.cookies).toEqual([]);
    expect(meta.calls).toEqual([]);
    await expect(disconnectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects.at(-1)).toBe("/account");
  });

  it("no env file in the repo turns it on", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const name of readdirSync(process.cwd()).filter((f) => f.startsWith(".env"))) {
      expect(readFileSync(join(process.cwd(), name), "utf8"), name).not.toMatch(/^\s*SOCIAL_POSTING_LIVE\s*=\s*["']?true/im);
    }
  });
});

describe("SOCIAL_POSTING_LIVE=true: connect, show both, revoke, reconnect needed, disconnect", () => {
  beforeEach(() => {
    process.env.SOCIAL_POSTING_LIVE = "true";
  });

  it("renders the not-connected page with the Connect button", async () => {
    const html = await page();
    expect(html).toContain(SOCIAL_HEADING);
    expect(html).toContain('data-social-status="not_connected"');
    expect(html).toContain(SOCIAL_BUTTON.not_connected!);
    expect(html).not.toContain("data-social-disconnect");
  });

  it("connect sends the owner to Facebook with a state cookie; the callback connects the Page and Instagram account and the page shows both", async () => {
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    const to = state.redirects[0]!;
    expect(to).toMatch(/^https:\/\/www\.facebook\.com\//);
    const stateValue = new URL(to).searchParams.get("state")!;
    expect(state.cookies[0]).toMatchObject({ name: SOCIAL_STATE_COOKIE, value: stateValue, httpOnly: true, sameSite: "lax", path: "/account/social" });

    const back = await callback();
    expect(back.status).toBe(303);
    expect(back.location).toBe("https://customerready.app/account/social?social=connected");
    expect(back.setCookie).toMatch(new RegExp(`${SOCIAL_STATE_COOKIE}=;`));
    expect(meta.calls).toEqual(["exchangeLoginCode", "extendUserToken", "grantedPermissions", "listPages"]);

    const html = await page({ social: "connected" });
    expect(html).toContain(SOCIAL_MESSAGES.connected!.line);
    expect(html).toContain('data-social-status="connected"');
    expect(html).toContain(SOCIAL_STATUS_LABEL.connected);
    expect(html).toMatch(/data-social-account="facebook"[\s\S]*Woodward Plumbing/);
    expect(html).toMatch(/data-social-account="instagram"[\s\S]*@woodwardplumbing/);
    expect(html).toContain("data-social-disconnect");
    expect(html).not.toContain("data-social-connect");
    expect(html).not.toMatch(TOKEN_SHAPES);
    expect(html).not.toContain(PAGE.pageId);
    expect(html).not.toContain(PAGE.instagram.id);
  });

  it("a revoked token: the page's check marks the connection and shows reconnect needed with Connect again", async () => {
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    await callback();
    meta.revokePage(PAGE.pageId);
    // The page re-checks after an hour; force it by dating the check back.
    const store = memorySocialStore();
    setSocialStoreForTests(store);
    // The same seal the connect uses, under the test key installed above.
    const sealed = sealPageToken(meta.pageTokenFor(PAGE.pageId), Buffer.alloc(32, 5));
    const row = await store.saveConnection({ tenantSlug: "woodward-plumbing", pageId: PAGE.pageId, pageName: PAGE.name, igAccountId: PAGE.instagram.id, igUsername: PAGE.instagram.username, scopes: [], pageTokenEnc: sealed }, new Date(Date.now() - 2 * 3600_000));
    const html = await page();
    expect(html).toContain('data-social-status="reconnect_needed"');
    expect(html).toContain(SOCIAL_BUTTON.reconnect_needed!);
    expect(html).toContain("data-social-disconnect");
    expect(html).toMatch(/data-social-account="facebook"[\s\S]*Woodward Plumbing/);
    expect((await store.forTenant("woodward-plumbing"))?.id).toBe(row.id);
    expect(html).not.toMatch(TOKEN_SHAPES);
  });

  it("disconnect writes our side and the page shows disconnected with a Connect button", async () => {
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    await callback();
    await expect(disconnectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects.at(-1)).toBe("/account/social?social=disconnected");
    const html = await page({ social: "disconnected" });
    expect(html).toContain('data-social-status="disconnected"');
    expect(html).toContain(SOCIAL_BUTTON.disconnected!);
    expect(html).not.toContain("data-social-disconnect");
  });

  it("the callback refuses a state that does not match the cookie, a cancel, and a missing code, reading nothing from Meta", async () => {
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    expect((await callback({ state: "forged-0123456789abcdef" })).location).toContain("social=state_mismatch");
    expect((await callback({}, null)).location).toContain("social=state_mismatch");
    expect((await callback({}, state.jar.get(SOCIAL_STATE_COOKIE)!, null)).location).toContain("social=state_mismatch");
    expect((await callback({ error: "access_denied", code: "" })).location).toContain("social=denied");
    expect((await callback({ code: "" })).location).toContain("social=denied");
    expect(meta.calls).toEqual([]);
  });

  it("several Pages: the page lists them without ids or tokens, choosing one connects it", async () => {
    meta = fakeMetaProvider({ pages: [PAGE, { pageId: "100200300400501", name: "Woodward Plumbing Northside", instagram: null }] });
    setMetaProviderForTests(meta);
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    expect((await callback()).location).toContain("social=choose");
    const html = await page({ social: "choose" });
    expect(html).toContain("Woodward Plumbing Northside");
    expect((html.match(/data-social-choose/g) ?? []).length).toBe(2);
    expect(html).not.toContain("100200300400501");
    expect(html).not.toMatch(TOKEN_SHAPES);
    const choiceId = /name="choice" value="([0-9a-f-]{36})"/.exec(html)![1]!;
    const fd = new FormData();
    fd.set("choice", choiceId);
    await expect(chooseSocialPageAction(fd)).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects.at(-1)).toBe("/account/social?social=connected");
    expect(await page()).toContain('data-social-status="connected"');
  });

  it("with no store or no key the page shows its unavailable line and connect refuses", async () => {
    setSocialStoreForTests(null);
    expect(await page()).toContain(SOCIAL_MESSAGES.unavailable!.line);
    await expect(connectSocialAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(state.redirects.at(-1)).toBe("/account/social?social=unavailable");
    expect(state.cookies).toEqual([]);
  });
});
