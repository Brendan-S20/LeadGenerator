import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Customer sign-out (security review 2026-09-28, L3): the session ends server
 * side, so a copied cookie stops working too, and the cookie is cleared.
 * Files backend, pinned before any store loads.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const jar = vi.hoisted(() => ({ values: new Map<string, string>(), sets: [] as Array<Record<string, unknown>> }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "localhost:3000" }),
  cookies: async () => ({
    get: (name: string) => (jar.values.has(name) ? { name, value: jar.values.get(name)! } : undefined),
    set: (opts: Record<string, unknown>) => {
      jar.sets.push(opts);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

const { signOutAction } = await import("./actions");
const { ACCOUNT_SESSION_COOKIE, createSession, readSession } = await import("@/app/_lib/accounts/session");
const { AccountView } = await import("./view");
const { emptySubscription } = await import("@/app/_lib/billing/store");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-signout-"));
  process.env.NORTHLIGHT_SESSIONS_DIR = dir;
  jar.values.clear();
  jar.sets = [];
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SESSIONS_DIR;
});

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return (err as { to: string }).to;
  }
  throw new Error("no redirect");
}

describe("signOutAction", () => {
  it("destroys the session server side, clears the cookie, and lands on /account", async () => {
    const session = await createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" });
    jar.values.set(ACCOUNT_SESSION_COOKIE, session.id);
    expect(await redirectOf(() => signOutAction())).toBe("/account");
    // The old cookie value no longer reads as signed in.
    expect(await readSession(session.id)).toBeNull();
    expect(jar.sets).toEqual([{ name: ACCOUNT_SESSION_COOKIE, value: "", httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 }]);
  });

  it("with no cookie, or a malformed one, still clears and lands on /account", async () => {
    jar.values.set(ACCOUNT_SESSION_COOKIE, "../../etc/passwd");
    expect(await redirectOf(() => signOutAction())).toBe("/account");
    expect(jar.sets[0]).toMatchObject({ name: ACCOUNT_SESSION_COOKIE, maxAge: 0 });
  });
});

describe("the account page's Sign out control", () => {
  it("renders a Sign out button bound to the action", () => {
    const html = renderToStaticMarkup(
      AccountView({
        businessName: "Acme Roofing",
        email: "o@x.com",
        subscription: { ...emptySubscription("acme"), state: "claimed", ownerEmail: "o@x.com" },
        previewLink: null,
        renewal: null,
        receiptRows: [],
        statusView: { state: "claimed", line: null, canceledSiteLine: null, exportProfile: null, exportSite: null },
        query: {},
        cancelAction: async () => undefined,
        chooseTierAction: async () => undefined,
        updateCardAction: async () => undefined,
        signOutAction: async () => undefined,
      }),
    );
    expect(html).toMatch(/<button type="submit" class="np-btn np-btn-ghost sign-out-btn">Sign out<\/button>/);
  });
});
