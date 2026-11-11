import { describe, expect, it } from "vitest";
import { memorySocialStore } from "@/lib/providers/db/social-connections";
import { fakeMetaProvider, META_REQUESTED_PERMISSIONS, openPageToken, type FakeMetaPage } from "@/lib/providers/meta";
import { CHECK_INTERVAL_MS, CHOICE_TTL_MS, callbackUrl, chooseSocialPage, disconnectSocial, finishSocialConnect, markSocialReconnectNeeded, refreshSocialStatus, startSocialConnect, type SocialLog } from "./connect";
import { ownerSocialView } from "./views";

/**
 * Issue #179's done list, on the fake: a test Page and Instagram account
 * connect and the view shows both; a revoked token shows "reconnect needed";
 * tokens never reach a view, a result or the log. The live test-mode connect
 * needs the unpublished Meta app and a test user, which is Brendan's run.
 */

const ORIGIN = "https://customerready.app";
const KEY = Buffer.alloc(32, 3);
const NOW = new Date("2026-11-11T15:00:00Z");
const STATE = "state-0123456789abcdef";
const PAGE: FakeMetaPage = { pageId: "100200300400500", name: "Woodward Plumbing", instagram: { id: "17841400000000001", username: "woodwardplumbing" } };
const PAGE_2: FakeMetaPage = { pageId: "100200300400501", name: "Woodward Plumbing Northside", instagram: null };

function setup(options: { pages?: readonly FakeMetaPage[]; permissions?: readonly string[]; key?: Buffer | null } = {}) {
  const store = memorySocialStore();
  const meta = fakeMetaProvider({ pages: options.pages ?? [PAGE], ...(options.permissions ? { permissions: options.permissions } : {}) });
  const log: SocialLog[] = [];
  let t = NOW.getTime();
  const deps = { store, meta, key: options.key === undefined ? KEY : options.key, enabled: true, now: () => new Date(t), log: (e: SocialLog) => void log.push(e) };
  return { store, meta, log, deps, advance: (ms: number) => (t += ms) };
}

const TOKEN_SHAPES = /EAA[A-Za-z0-9]+|code-[A-Za-z0-9-]+/;

describe("connect: a test Page and its Instagram account", () => {
  it("start: the dialog URL points at Facebook with our callback; nothing is called", () => {
    const { deps, meta } = setup();
    const out = startSocialConnect({ tenantSlug: "woodward-plumbing", origin: ORIGIN, state: STATE }, deps);
    expect(out.ok).toBe(true);
    if (out.ok) {
      const url = new URL(out.url);
      expect(url.hostname).toBe("www.facebook.com");
      expect(url.searchParams.get("redirect_uri")).toBe("https://customerready.app/account/social/callback");
      expect(url.searchParams.get("state")).toBe(STATE);
    }
    expect(callbackUrl("https://customerready.app/")).toBe("https://customerready.app/account/social/callback");
    expect(meta.calls).toEqual([]);
  });

  it("flag off, no store, no key, not configured: start refuses in that order, calling nothing", () => {
    const { deps, meta } = setup();
    expect(startSocialConnect({ tenantSlug: "t", origin: ORIGIN, state: STATE }, { ...deps, enabled: false })).toEqual({ ok: false, reason: "disabled" });
    expect(startSocialConnect({ tenantSlug: "t", origin: ORIGIN, state: STATE }, { ...deps, store: null })).toEqual({ ok: false, reason: "unavailable" });
    expect(startSocialConnect({ tenantSlug: "t", origin: ORIGIN, state: STATE }, { ...deps, key: null })).toEqual({ ok: false, reason: "unavailable" });
    expect(startSocialConnect({ tenantSlug: "t", origin: ORIGIN, state: STATE }, { ...deps, meta: fakeMetaProvider({ configured: false }) })).toEqual({ ok: false, reason: "not_configured" });
    expect(meta.calls).toEqual([]);
  });

  it("finish: exchanges, extends, checks permissions, lists Pages, and with one Page connects it with its Instagram account", async () => {
    const { deps, meta, store } = setup();
    const out = await finishSocialConnect({ tenantSlug: "woodward-plumbing", code: "code-abc", origin: ORIGIN }, deps);
    expect(out).toMatchObject({ ok: true, kind: "connected", connection: { tenantSlug: "woodward-plumbing", pageId: PAGE.pageId, pageName: "Woodward Plumbing", igAccountId: "17841400000000001", igUsername: "woodwardplumbing", scopes: META_REQUESTED_PERMISSIONS } });
    expect(meta.calls).toEqual(["exchangeLoginCode", "extendUserToken", "grantedPermissions", "listPages"]);
    const view = await ownerSocialView("woodward-plumbing", { store, enabled: true });
    expect(view).toEqual({ kind: "ready", status: "connected", facebook: { name: "Woodward Plumbing" }, instagram: { username: "woodwardplumbing" }, since: NOW, choices: [] });
    // The stored ciphertext opens to the Page token, under the key only.
    const row = (await store.forTenant("woodward-plumbing"))!;
    const sealed = (await store.pageTokenCiphertext(row.id))!;
    expect(openPageToken(sealed, KEY)).toBe(meta.pageTokenFor(PAGE.pageId));
    expect(Buffer.from(sealed).toString("latin1")).not.toMatch(TOKEN_SHAPES);
  });

  it("a Page with no Instagram account connects alone, and the view says so", async () => {
    const { deps, store } = setup({ pages: [PAGE_2] });
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    expect(await ownerSocialView("t", { store, enabled: true })).toMatchObject({ status: "connected", facebook: { name: PAGE_2.name }, instagram: null });
  });

  it("several Pages: offers them for ten minutes, the owner picks one, the rest are dropped", async () => {
    const { deps, store, advance, log } = setup({ pages: [PAGE, PAGE_2] });
    const out = await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    expect(out).toEqual({ ok: true, kind: "choose", count: 2 });
    const view = await ownerSocialView("t", { store, enabled: true, now: () => NOW });
    expect(view).toMatchObject({ status: "not_connected", facebook: null, choices: [{ name: "Woodward Plumbing", igUsername: "woodwardplumbing" }, { name: "Woodward Plumbing Northside", igUsername: null }] });
    expect(JSON.stringify(view)).not.toMatch(TOKEN_SHAPES);
    const choice = view.kind === "ready" ? view.choices[1]! : undefined;
    // Another tenant cannot take this tenant's choice.
    expect(await chooseSocialPage({ tenantSlug: "other", choiceId: choice!.id }, deps)).toEqual({ ok: false, reason: "choice_expired" });
    advance(1000);
    const chosen = await chooseSocialPage({ tenantSlug: "t", choiceId: choice!.id }, deps);
    expect(chosen).toMatchObject({ ok: true, connection: { pageId: PAGE_2.pageId, igUsername: null } });
    expect(await store.choices("t", new Date())).toEqual([]);
    expect(log.map((e) => e.event)).toEqual(["social.connect.offered", "social.connect.connected"]);
  });

  it("an offered list expires", async () => {
    const { deps, store, advance } = setup({ pages: [PAGE, PAGE_2] });
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    const [choice] = await store.choices("t", NOW);
    advance(CHOICE_TTL_MS + 1);
    expect(await chooseSocialPage({ tenantSlug: "t", choiceId: choice!.id }, deps)).toEqual({ ok: false, reason: "choice_expired" });
    expect(await store.choices("t", new Date(NOW.getTime() + CHOICE_TTL_MS + 1))).toEqual([]);
  });

  it("refusals: flag off, missing permission, no Pages, Meta failing, a Page another tenant holds; nothing stored, nothing quoted", async () => {
    const off = setup();
    expect(await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, { ...off.deps, enabled: false })).toEqual({ ok: false, reason: "disabled" });
    expect(off.meta.calls).toEqual([]);

    const partial = setup({ permissions: ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "instagram_basic"] });
    expect(await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, partial.deps)).toEqual({ ok: false, reason: "permissions_missing" });
    expect(partial.meta.calls).not.toContain("listPages");
    expect(await partial.store.forTenant("t")).toBeNull();

    const none = setup({ pages: [] });
    expect(await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, none.deps)).toEqual({ ok: false, reason: "no_pages" });

    const down = setup();
    down.meta.failNext("unavailable");
    expect(await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, down.deps)).toEqual({ ok: false, reason: "failed" });
    expect(await finishSocialConnect({ tenantSlug: "t", code: "not-from-facebook", origin: ORIGIN }, down.deps)).toEqual({ ok: false, reason: "failed" });

    const taken = setup();
    await finishSocialConnect({ tenantSlug: "first", code: "code-1", origin: ORIGIN }, taken.deps);
    expect(await finishSocialConnect({ tenantSlug: "second", code: "code-2", origin: ORIGIN }, taken.deps)).toEqual({ ok: false, reason: "page_taken" });
    expect(await taken.store.forTenant("second")).toBeNull();
    for (const s of [off, partial, none, down, taken]) expect(JSON.stringify(s.log)).not.toMatch(TOKEN_SHAPES);
  });
});

describe("a revoked token shows reconnect needed", () => {
  it("the owner removes the permission at Facebook: the next check marks the connection and the view says reconnect needed", async () => {
    const { deps, meta, store, advance, log } = setup();
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    expect(await refreshSocialStatus("t", deps)).toBe("skipped");
    advance(CHECK_INTERVAL_MS + 1);
    expect(await refreshSocialStatus("t", deps)).toBe("ok");
    meta.revokePage(PAGE.pageId);
    expect(await refreshSocialStatus("t", deps)).toBe("skipped");
    expect(await refreshSocialStatus("t", deps, { force: true })).toBe("reconnect_needed");
    const view = await ownerSocialView("t", { store, enabled: true });
    expect(view).toMatchObject({ status: "reconnect_needed", facebook: { name: "Woodward Plumbing" }, instagram: { username: "woodwardplumbing" } });
    expect(log.at(-1)).toEqual({ event: "social.check.reconnect_needed", tenantSlug: "t", pageId: PAGE.pageId, reason: "token_invalid" });
    // Once marked, no further check calls Meta until the owner reconnects.
    const before = meta.calls.length;
    expect(await refreshSocialStatus("t", deps, { force: true })).toBe("skipped");
    expect(meta.calls).toHaveLength(before);
  });

  it("a later phase's post failing with unauthorized uses the same mark", async () => {
    const { deps, store } = setup();
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    expect(await markSocialReconnectNeeded("t", "permission_lost", deps)).toBe("reconnect_needed");
    expect((await store.forTenant("t"))?.reconnectReason).toBe("permission_lost");
    expect(await markSocialReconnectNeeded("nobody", "permission_lost", deps)).toBe("skipped");
  });

  it("a throttled or unavailable check changes nothing", async () => {
    const { deps, meta, store } = setup();
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    meta.failNext("rate_limited");
    expect(await refreshSocialStatus("t", deps, { force: true })).toBe("skipped");
    expect(await ownerSocialView("t", { store, enabled: true })).toMatchObject({ status: "connected" });
  });

  it("reconnecting the same Page replaces the token in place and clears the mark; a different Page replaces the row", async () => {
    const { deps, meta, store } = setup({ pages: [PAGE] });
    await finishSocialConnect({ tenantSlug: "t", code: "code-1", origin: ORIGIN }, deps);
    const first = (await store.forTenant("t"))!;
    await markSocialReconnectNeeded("t", "token_invalid", deps);
    await finishSocialConnect({ tenantSlug: "t", code: "code-2", origin: ORIGIN }, deps);
    const again = (await store.forTenant("t"))!;
    expect(again.id).toBe(first.id);
    expect(again.reconnectNeededAt).toBeNull();
    expect(await ownerSocialView("t", { store, enabled: true })).toMatchObject({ status: "connected" });
    meta.revokePage(PAGE.pageId);
    const other = setup({ pages: [PAGE_2] });
    await finishSocialConnect({ tenantSlug: "t", code: "code-3", origin: ORIGIN }, { ...deps, meta: other.meta });
    const replaced = (await store.forTenant("t"))!;
    expect(replaced.id).not.toBe(first.id);
    expect(replaced.pageId).toBe(PAGE_2.pageId);
    expect(await store.liveForPage(PAGE.pageId)).toBeNull();
    expect(await store.pageTokenCiphertext(first.id)).toBeNull();
  });
});

describe("disconnect", () => {
  it("writes our side only, nulls the token, works with the flag off, and the view shows disconnected", async () => {
    const { deps, meta, store, log } = setup();
    await finishSocialConnect({ tenantSlug: "t", code: "code-abc", origin: ORIGIN }, deps);
    const row = (await store.forTenant("t"))!;
    const calls = meta.calls.length;
    expect(await disconnectSocial("t", { store, now: deps.now, log: deps.log })).toEqual({ ok: true });
    expect(meta.calls).toHaveLength(calls);
    expect(await store.pageTokenCiphertext(row.id)).toBeNull();
    expect(await ownerSocialView("t", { store, enabled: true })).toMatchObject({ status: "disconnected", facebook: null, instagram: null });
    expect(await disconnectSocial("t", { store })).toEqual({ ok: false, reason: "not_connected" });
    expect(await disconnectSocial("t", { store: null })).toEqual({ ok: false, reason: "unavailable" });
    expect(log.at(-1)).toEqual({ event: "social.disconnected", tenantSlug: "t", pageId: PAGE.pageId });
    // The Page is free for a new connect, by this tenant or another.
    expect(await finishSocialConnect({ tenantSlug: "other", code: "code-x", origin: ORIGIN }, deps)).toMatchObject({ ok: true, kind: "connected" });
  });
});

describe("tokens never reach an owner session or a log", () => {
  it("no result, view, choice or log line carries a token or a code, and the store's row shape has no token field", async () => {
    const { deps, store, log } = setup({ pages: [PAGE, PAGE_2] });
    const offered = await finishSocialConnect({ tenantSlug: "t", code: "code-secret", origin: ORIGIN }, deps);
    const [choice] = await store.choices("t", NOW);
    const chosen = await chooseSocialPage({ tenantSlug: "t", choiceId: choice!.id }, deps);
    await refreshSocialStatus("t", deps, { force: true });
    const row = await store.forTenant("t");
    const view = await ownerSocialView("t", { store, enabled: true });
    for (const value of [offered, chosen, row, view, log, choice]) {
      const json = JSON.stringify(value);
      expect(json).not.toMatch(TOKEN_SHAPES);
      expect(json).not.toMatch(/token|secret/i);
    }
    expect(Object.keys(row!)).not.toEqual(expect.arrayContaining([expect.stringMatching(/token/i)]));
  });

  it("the owner-facing modules never import the token opener or the ciphertext reader", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const rel of ["src/app/_lib/social/views.ts", "src/app/control/account/social/view.tsx", "src/app/control/account/social/page.tsx", "src/app/control/account/social/actions.ts", "src/app/control/account/social/callback/route.ts"]) {
      const text = readFileSync(join(process.cwd(), rel), "utf8");
      expect(text, rel).not.toMatch(/openPageToken|pageTokenCiphertext|pageTokenEnc|sealPageToken/);
    }
  });

  it("the owner view is keyed by the owner's own slug and never shows another tenant's accounts", async () => {
    const { deps, store } = setup();
    await finishSocialConnect({ tenantSlug: "alpha", code: "code-1", origin: ORIGIN }, deps);
    expect(await ownerSocialView("bravo", { store, enabled: true })).toEqual({ kind: "ready", status: "not_connected", facebook: null, instagram: null, since: null, choices: [] });
    expect(await ownerSocialView("alpha", { store, enabled: false })).toEqual({ kind: "hidden" });
    expect(await ownerSocialView("alpha", { store: null, enabled: true })).toEqual({ kind: "unavailable" });
  });
});
