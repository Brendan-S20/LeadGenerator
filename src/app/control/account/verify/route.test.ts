import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Single-use magic links through the real verify route (INV-28 ruling
 * 2026-09-27: "a test that a second use of the same link is refused and signs
 * nobody in"). Files backend, pinned before any store loads; the postgres
 * path's fail-closed refusal is proven in `magic-link-use.test.ts`.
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

const failSession = vi.hoisted(() => ({ on: false }));
vi.mock("@/app/_lib/accounts/session", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/accounts/session")>();
  return {
    ...real,
    createSession: async (args: Parameters<typeof real.createSession>[0]) => {
      if (failSession.on) throw new Error("session store down");
      return real.createSession(args);
    },
  };
});

const failClaim = vi.hoisted(() => ({ on: false }));
vi.mock("@/app/_lib/accounts/claim-owner", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/accounts/claim-owner")>();
  return {
    ...real,
    claimOwnerIfUnowned: async (...args: Parameters<typeof real.claimOwnerIfUnowned>) => {
      if (failClaim.on) throw new Error("subscription store down");
      return real.claimOwnerIfUnowned(...args);
    },
  };
});

const { GET } = await import("./route");
const { mintMagicLinkToken, MAGIC_LINK_TTL_SECONDS } = await import("@/app/_lib/accounts/magic-link");
const { ACCOUNT_SESSION_COOKIE } = await import("@/app/_lib/accounts/session");
const { loadSubscription } = await import("@/app/_lib/billing/store");

const SECRET = "v".repeat(40);
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-verify-"));
  process.env.ACCOUNT_MAGIC_LINK_SECRET = SECRET;
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
  process.env.NORTHLIGHT_SESSIONS_DIR = join(dir, "accounts", "sessions");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
  delete process.env.NORTHLIGHT_SESSIONS_DIR;
  delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
});

function visit(token: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost:3000/account/verify?token=${encodeURIComponent(token)}`));
}

function sessionFiles(): string[] {
  try {
    return readdirSync(join(dir, "accounts", "sessions"));
  } catch {
    return [];
  }
}

function outcome(res: Response): { location: string; setsSession: boolean } {
  const location = res.headers.get("location") ?? "";
  const cookie = res.headers.get("set-cookie") ?? "";
  return { location, setsSession: cookie.includes(`${ACCOUNT_SESSION_COOKIE}=`) };
}

describe("GET /account/verify: a magic link signs in once", () => {
  it("the first use signs in; a second use of the same link is refused and signs nobody in", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });

    const first = outcome(await visit(token));
    expect(first.location).toBe("http://localhost:3000/account");
    expect(first.setsSession).toBe(true);
    expect(sessionFiles()).toHaveLength(1);

    const second = outcome(await visit(token));
    expect(second.location).toBe("http://localhost:3000/account?error=used");
    expect(second.setsSession).toBe(false);
    expect(sessionFiles()).toHaveLength(1);

    // And a third, for good measure: still refused, still one session.
    expect(outcome(await visit(token)).location).toBe("http://localhost:3000/account?error=used");
    expect(sessionFiles()).toHaveLength(1);
  });

  it("two clicks racing on one link: exactly one signs in", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    const results = (await Promise.all([visit(token), visit(token), visit(token)])).map(outcome);
    expect(results.filter((r) => r.setsSession)).toHaveLength(1);
    expect(results.filter((r) => r.location.endsWith("?error=used"))).toHaveLength(2);
    expect(sessionFiles()).toHaveLength(1);
  });

  it("an expired link is refused, signs nobody in, and records no use", async () => {
    const minted = new Date(Date.now() - (MAGIC_LINK_TTL_SECONDS + 60) * 1000);
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env, now: minted });
    const res = outcome(await visit(token));
    // No owner on record yet: the /account email box would mail nothing (issue #898).
    expect(res.location).toBe("http://localhost:3000/account?error=expired_unclaimed");
    expect(res.setsSession).toBe(false);
    expect(sessionFiles()).toHaveLength(0);
    expect(() => readdirSync(join(dir, "accounts", "used-links"))).toThrow();
  });

  it("an expired link for the owner on record points at the email box; for any other address it does not", async () => {
    const minted = new Date(Date.now() - (MAGIC_LINK_TTL_SECONDS + 60) * 1000);
    await visit(await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env }));
    const mine = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env, now: minted });
    const theirs = await mintMagicLinkToken("other@example.com", "vandenberg-roofing", { env: process.env, now: minted });
    expect(outcome(await visit(mine)).location).toBe("http://localhost:3000/account?error=expired");
    expect(outcome(await visit(theirs)).location).toBe("http://localhost:3000/account?error=expired_unclaimed");
  });

  it("a second, separately minted link for the same owner still works once", async () => {
    const one = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env, now: new Date(Date.now() - 5000) });
    const two = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    expect(one).not.toBe(two);
    expect(outcome(await visit(one)).setsSession).toBe(true);
    expect(outcome(await visit(two)).setsSession).toBe(true);
    expect(outcome(await visit(one)).location).toContain("error=used");
    expect(outcome(await visit(two)).location).toContain("error=used");
  });

  it("a tampered link is refused before any use is recorded", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    const tampered = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
    expect(outcome(await visit(tampered)).location).toBe("http://localhost:3000/account?error=bad_signature");
    // The genuine link was not burned by the forgery.
    expect(outcome(await visit(token)).setsSession).toBe(true);
  });
});

describe("GET /account/verify: a failure after the link's use is recorded (issue #898)", () => {
  afterEach(() => {
    failSession.on = false;
    failClaim.on = false;
  });

  it("gives an address that never became the owner its own code", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    failClaim.on = true;
    const res = outcome(await visit(token));
    expect(res.location).toBe("http://localhost:3000/account?error=sign_in_failed_used_unclaimed");
    expect(res.setsSession).toBe(false);
    expect((await loadSubscription("vandenberg-roofing")).ownerEmail).toBeNull();
  });

  it("says the link cannot be tried again", async () => {
    await visit(await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env, now: new Date(Date.now() - 5000) }));
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    failSession.on = true;
    const res = outcome(await visit(token));
    expect(res.location).toBe("http://localhost:3000/account?error=sign_in_failed_used");
    expect(res.setsSession).toBe(false);
    failSession.on = false;
    expect(outcome(await visit(token)).location).toBe("http://localhost:3000/account?error=used");
  });
});

describe("GET /account/verify: the owner email is written here, once (security review H1)", () => {
  it("the first followed link on an unowned tenant makes its address the owner", async () => {
    expect((await loadSubscription("vandenberg-roofing")).ownerEmail).toBeNull();
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    expect(outcome(await visit(token)).setsSession).toBe(true);
    const record = await loadSubscription("vandenberg-roofing");
    expect(record.ownerEmail).toBe("owner@example.com");
    expect(record.state).toBe("claimed");
    expect(record.accountId).not.toBeNull();
  });

  it("once owned, a link minted for another address signs nobody in and changes nothing", async () => {
    const owner = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    const stranger = await mintMagicLinkToken("stranger@example.com", "vandenberg-roofing", { env: process.env });
    expect(outcome(await visit(owner)).setsSession).toBe(true);
    const res = outcome(await visit(stranger));
    expect(res.location).toBe("http://localhost:3000/account?error=email_mismatch");
    expect(res.setsSession).toBe(false);
    expect(sessionFiles()).toHaveLength(1);
    expect((await loadSubscription("vandenberg-roofing")).ownerEmail).toBe("owner@example.com");
  });

  it("two addresses' links followed at once on an unowned tenant: one owner, and only that address is signed in", async () => {
    const a = await mintMagicLinkToken("a@example.com", "vandenberg-roofing", { env: process.env });
    const b = await mintMagicLinkToken("b@example.com", "vandenberg-roofing", { env: process.env });
    const results = (await Promise.all([visit(a), visit(b)])).map(outcome);
    const owner = (await loadSubscription("vandenberg-roofing")).ownerEmail;
    expect(owner === "a@example.com" || owner === "b@example.com").toBe(true);
    const ownerIndex = owner === "a@example.com" ? 0 : 1;
    expect(results[1 - ownerIndex]!.setsSession).toBe(false);
    expect(sessionFiles().length).toBeLessThanOrEqual(1);
  });
});

describe("GET /account/verify: the session cookie is host-only (docs/12)", () => {
  it("on the bare control domain, the account session cookie carries no Domain attribute, so no tenant subdomain ever receives it", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "vandenberg-roofing", { env: process.env });
    const res = await GET(new NextRequest(`https://customerready.app/account/verify?token=${encodeURIComponent(token)}`, { headers: { host: "customerready.app" } }));
    const cookies = res.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith(`${ACCOUNT_SESSION_COOKIE}=`));
    expect(session).toBeDefined();
    for (const c of cookies) expect(c).not.toMatch(/;\s*domain=/i);
    expect(session).toMatch(/;\s*httponly/i);
    expect(session).toMatch(/;\s*secure/i);
    expect(session).toMatch(/;\s*path=\/(;|$)/i);
  });
});
