import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { checkOperatorSession, hashOperatorSecret, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { inMemoryOpsAccounts, installOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { fakeDb } from "@/lib/providers/db";
import { setGateStateForTests } from "./gate-state";
import { GET, POST } from "./route";
import {
  OPERATOR_FIELD,
  PASSPHRASE_FIELD,
  RETURN_FIELD,
  SIGN_IN_FAILED_LINE,
  SIGN_IN_FAILURE_DELAY_MS,
  SIGN_IN_MAX_BODY_BYTES,
  renderSignInForm,
} from "./sign-in-form";

/**
 * The way into the back house, called the way Next calls it. These are gate
 * tests and do not get skipped: this handler is the only thing that turns a
 * passphrase into a session, and the one ops surface that answers 200 to a
 * stranger.
 */

const PASSPHRASE = "maple ladder, quiet river at 42";
const saved = process.env.OPS_TOKEN;

beforeEach(() => {
  process.env.OPS_TOKEN = PASSPHRASE;
  expect(PASSPHRASE.length).toBeGreaterThanOrEqual(OPS_TOKEN_MIN_LENGTH);
  // Fresh, empty gate state per test (INV-28 clause 4), under either
  // DATA_BACKEND. The cap itself is `cap.test.ts`.
  setGateStateForTests(fakeDb().opsSigninFailures);
});

afterEach(() => {
  setGateStateForTests(null);
  if (saved === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved;
});

function getReq(query = "", cookie?: string): NextRequest {
  return new NextRequest(`http://localhost/control/ops/enter${query}`, {
    headers: { host: "localhost:3000", ...(cookie === undefined ? {} : { cookie }) },
  });
}

function postReq(
  body: string,
  opts: { query?: string; type?: string; headers?: Record<string, string> } = {},
): NextRequest {
  return new NextRequest(`http://localhost/control/ops/enter${opts.query ?? ""}`, {
    method: "POST",
    body,
    headers: {
      host: "localhost:3000",
      "content-type": opts.type ?? "application/x-www-form-urlencoded",
      ...opts.headers,
    },
  });
}

function form(passphrase: string): string {
  return new URLSearchParams({ passphrase }).toString();
}

function sessionCookie(res: Response): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${OPS_SESSION_COOKIE}=`));
}

function expectForm(res: Response): void {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(sessionCookie(res)).toBeUndefined();
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

describe("GET /ops/enter", () => {
  it("renders the passphrase form, noindex, posting to itself", async () => {
    const res = GET(getReq());
    expectForm(res);
    const html = await res.text();
    expect(html).toContain('<form method="post" action="/ops/enter">');
    expect(html).toMatch(/<input[^>]*type="password"[^>]*autocomplete="current-password"/);
    expect(html).toContain('name="passphrase"');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toContain(SIGN_IN_FAILED_LINE);
    expect(html).not.toContain("<script");
  });

  it("grants nothing to the retired ?t= URL, and never echoes it", async () => {
    const res = GET(getReq(`?t=${encodeURIComponent(PASSPHRASE)}`));
    expectForm(res);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await res.text()).not.toContain("maple ladder");
  });

  it("looks the same whether or not OPS_TOKEN is set", async () => {
    const withToken = await GET(getReq()).text();
    delete process.env.OPS_TOKEN;
    const without = GET(getReq());
    expectForm(without);
    expect(await without.text()).toBe(withToken);
  });

  it("expires a leftover raw-token cookie from the retired entry", () => {
    const res = GET(getReq("", `nl_ops=${encodeURIComponent(PASSPHRASE)}`));
    expectForm(res);
    const purge = res.headers.getSetCookie().find((c) => c.startsWith("nl_ops="));
    expect(purge).toMatch(/^nl_ops=;/);
    expect(purge).toMatch(/Max-Age=0/i);
    expect(purge).toMatch(/Path=\/(;|$)/);
  });
});

describe("POST /ops/enter, the right passphrase", () => {
  it("303s to /ops with a signed 12 hour session that is not the passphrase", async () => {
    const res = await POST(postReq(form(PASSPHRASE)));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops");
    expect(res.headers.get("cache-control")).toBe("no-store, private");

    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    const c = cookie as string;
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=lax/i);
    expect(c).toMatch(/Path=\/ops(;|$)/);
    expect(c).toMatch(/Max-Age=43200/);
    expect(c).not.toMatch(/Secure/i);

    const value = decodeURIComponent(c.slice(`${OPS_SESSION_COOKIE}=`.length).split(";")[0] as string);
    expect(value).not.toContain(PASSPHRASE);
    expect(value).not.toContain(encodeURIComponent(PASSPHRASE));
    expect(value).not.toContain("maple");
    expect(checkOperatorSession(value).ok).toBe(true);
  });

  it("marks the cookie Secure on https and redirects on the host the visitor used", async () => {
    const res = await POST(
      postReq(form(PASSPHRASE), { headers: { host: "app.example.test", "x-forwarded-proto": "https" } }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://app.example.test/ops");
    expect(sessionCookie(res)).toMatch(/Secure/i);
  });

  it("tolerates a trailing newline from a paste", async () => {
    const res = await POST(postReq(form(`${PASSPHRASE}\n`)));
    expect(res.status).toBe(303);
  });
});

describe("POST /ops/enter, every failure", () => {
  async function expectFailure(req: NextRequest): Promise<string> {
    const { value: res, ms } = await timed(() => POST(req));
    expect(ms).toBeGreaterThanOrEqual(300);
    expectForm(res);
    const html = await res.text();
    expect(html).toContain(SIGN_IN_FAILED_LINE);
    return html;
  }

  it("re-renders the form with the failure line after the fixed delay", async () => {
    await expectFailure(postReq(form(`${PASSPHRASE.slice(0, -1)}3`)));
  });

  it("fails the same way with OPS_TOKEN unset, so the response reveals nothing", async () => {
    const wrong = await expectFailure(postReq(form("not the passphrase at all, no")));
    delete process.env.OPS_TOKEN;
    const unset = await expectFailure(postReq(form(PASSPHRASE)));
    expect(unset).toBe(wrong);
  });

  it("fails with a configured passphrase under 24 characters, presented exactly", async () => {
    process.env.OPS_TOKEN = "too short a phrase";
    await expectFailure(postReq(form("too short a phrase")));
  });

  it("never reads the passphrase from the URL, even on a POST", async () => {
    await expectFailure(postReq("", { query: `?t=${encodeURIComponent(PASSPHRASE)}` }));
    await expectFailure(
      postReq(form("wrong"), { query: `?passphrase=${encodeURIComponent(PASSPHRASE)}` }),
    );
  });

  it("refuses a body that is not the urlencoded form, or is oversized", async () => {
    await expectFailure(postReq(JSON.stringify({ passphrase: PASSPHRASE }), { type: "application/json" }));
    await expectFailure(postReq(`${form(PASSPHRASE)}&pad=${"x".repeat(SIGN_IN_MAX_BODY_BYTES)}`));
  });
});

describe("POST /ops/enter, named operator sign-in", () => {
  const NAMED = "river maple, nine sharp here";
  const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

  afterEach(() => {
    installOpsAccounts(null);
    if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
    else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
  });

  function namedReq(operator: string, passphrase: string): NextRequest {
    return postReq(new URLSearchParams({ [OPERATOR_FIELD]: operator, [PASSPHRASE_FIELD]: passphrase }).toString());
  }

  it("is cleanly unavailable with no accounts backing: a named attempt fails like any other", async () => {
    // No installOpsAccounts: files-mode default. The shared passphrase still works.
    const res = await POST(namedReq("Bren North", NAMED));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeUndefined();
    expect(await res.text()).toContain(SIGN_IN_FAILED_LINE);
  });

  it("mints a write-capable session for a correct name and passphrase", async () => {
    process.env.OPS_SESSION_SIGNING_SECRET = "s".repeat(40);
    const accounts = inMemoryOpsAccounts();
    await accounts.createOperator({ displayName: "Bren North", secretScrypt: hashOperatorSecret(NAMED) });
    installOpsAccounts(accounts);

    const res = await POST(namedReq("Bren North", NAMED));
    expect(res.status).toBe(303);
    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    const value = decodeURIComponent((cookie as string).slice(`${OPS_SESSION_COOKIE}=`.length).split(";")[0] as string);
    expect(value.startsWith("w1.")).toBe(true);
    const verdict = checkOperatorSession(value);
    expect(verdict.ok && verdict.capability).toBe("write");
  });

  it("refuses a wrong passphrase for a real operator", async () => {
    process.env.OPS_SESSION_SIGNING_SECRET = "s".repeat(40);
    const accounts = inMemoryOpsAccounts();
    await accounts.createOperator({ displayName: "Bren North", secretScrypt: hashOperatorSecret(NAMED) });
    installOpsAccounts(accounts);

    const res = await POST(namedReq("Bren North", "not the passphrase at all"));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeUndefined();
  });
});

/**
 * Issue #195: the sign-in link on the signed-out screen carries the page asked
 * for as `?next=`, the form carries it on in a hidden field, and a success
 * lands there. Only a same-origin `/ops` path is ever honored.
 */
describe("the return path (#195)", () => {
  const HIDDEN = (path: string) => `<input type="hidden" name="${RETURN_FIELD}" value="${path}">`;

  function signIn(next: string | null, opts: { query?: string } = {}): Promise<Response> {
    const body = new URLSearchParams({ passphrase: PASSPHRASE });
    if (next !== null) body.set(RETURN_FIELD, next);
    return POST(postReq(body.toString(), opts));
  }

  it("GET carries a safe ?next= into the form as a hidden field", async () => {
    const res = GET(getReq("?next=%2Fops%2Fwork%3Ffilter%3Dopen"));
    expectForm(res);
    const html = await res.text();
    expect(html).toContain(HIDDEN("/ops/work?filter=open"));
    expect(html).toContain('<form method="post" action="/ops/enter">');
  });

  it.each([
    "https://evil.example/ops",
    "//evil.example",
    "/\\evil.example",
    "/ops/%2e%2e/account",
    "/account",
    "/ops/enter",
    "/opsx",
  ])("GET drops an unsafe ?next= (%j): the plain form", async (next) => {
    const res = GET(getReq(`?next=${encodeURIComponent(next)}`));
    expectForm(res);
    const html = await res.text();
    expect(html).not.toContain(`name="${RETURN_FIELD}"`);
    expect(html).not.toContain("evil.example");
  });

  it("GET with no ?next= is byte for byte the form it was before", async () => {
    const plain = await GET(getReq()).text();
    expect(plain).toBe(renderSignInForm({ failed: false }));
    expect(plain).not.toContain(`name="${RETURN_FIELD}"`);
  });

  it("a successful sign-in 303s to the carried page, with the session cookie", async () => {
    const res = await signIn("/ops/work?filter=open");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/work?filter=open");
    expect(sessionCookie(res)).toBeDefined();
  });

  it("a successful sign-in with no return path still 303s to /ops", async () => {
    const res = await signIn(null);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops");
  });

  it.each([
    "https://evil.example/ops",
    "http://evil.example",
    "//evil.example",
    "//evil.example/ops",
    "/\\evil.example",
    "\\\\evil.example",
    "/ops\\..\\..\\evil",
    "/ops/%2F%2Fevil.example",
    "/ops/%2e%2e/account",
    "/ops//evil.example",
    "/ops/../account",
    "/account",
    "/opsx",
    "javascript:alert(1)",
    "/ops\r\nLocation: https://evil.example",
    "/ops/enter",
    "/ops/sign-out",
  ])("an unsafe return path (%j) is dropped: the sign-in lands on /ops, our own origin", async (next) => {
    const res = await signIn(next);
    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    expect(location).toBe("http://localhost:3000/ops");
    expect(new URL(location).origin).toBe("http://localhost:3000");
  });

  it("the POST takes the return path from the body only, never its query string", async () => {
    const res = await signIn(null, { query: "?next=%2Fops%2Fwork" });
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops");
  });

  it("a failed sign-in is the same plain failure, after the same delay, with or without a return path", async () => {
    const body = new URLSearchParams({ passphrase: "not it", [RETURN_FIELD]: "/ops/work" }).toString();
    const { value: res, ms } = await timed(() => POST(postReq(body)));
    expectForm(res);
    expect(ms).toBeGreaterThanOrEqual(SIGN_IN_FAILURE_DELAY_MS - 20);
    const withPath = await res.text();
    const without = await (await POST(postReq(form("not it")))).text();
    expect(withPath).toBe(without);
    expect(withPath).toBe(renderSignInForm({ failed: true }));
    expect(withPath).toContain(SIGN_IN_FAILED_LINE);
    expect(withPath).not.toContain(`name="${RETURN_FIELD}"`);
  });

  it("the credential never rides in the return path: the sign-in link and the form carry only a page path", async () => {
    const html = await GET(getReq(`?next=${encodeURIComponent("/ops/work")}`)).text();
    expect(html).not.toContain(PASSPHRASE);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('method="post"');
  });
});
