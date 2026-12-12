import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mintOperatorSession, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "./gate";

/**
 * The enforcement point, tested at the point of enforcement rather than only
 * at the pure function underneath it. "No valid session returns 404" is the
 * requirement and this is the assertion that it is a 404: in the App Router,
 * `notFound()` is how a Server Component produces one, so asserting that it
 * was called is asserting the status code.
 *
 * This test does not get skipped. It is the only thing standing between a
 * misconfigured deployment and a public listing of every prospect, every
 * owner email address and every live magic-link sign-in URL in the outbox.
 */

const shared = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  accountCookie: undefined as string | undefined,
  // The middleware's page-GET mark (OPS_RETURN_HEADER). Undefined is what
  // every request but a GET or HEAD of an /ops path carries.
  returnHeader: undefined as string | undefined,
  notFoundCalls: 0,
  unauthorizedCalls: 0,
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => {
        if (name === "nl_ops_session" && shared.cookie !== undefined) return { name, value: shared.cookie };
        if (name === "nl_account_session" && shared.accountCookie !== undefined) return { name, value: shared.accountCookie };
        return undefined;
      },
    }),
  headers: () =>
    Promise.resolve({
      get: (name: string) => (name === "x-cr-ops-return" && shared.returnHeader !== undefined ? shared.returnHeader : null),
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    shared.notFoundCalls += 1;
    throw new Error("NEXT_NOT_FOUND");
  },
  unauthorized: () => {
    shared.unauthorizedCalls += 1;
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;401");
  },
}));

// Imported after the `vi.mock` calls for readability only: Vitest hoists them
// above every import in this file, so this binding already sees the fakes.
import { requireOperator } from "./require-operator";
import { OPS_RETURN_HEADER } from "./return-path";
import { ACCOUNT_SESSION_COOKIE } from "@/app/_lib/accounts/session";

const TOKEN = "o".repeat(OPS_TOKEN_MIN_LENGTH);
const originalToken = process.env.OPS_TOKEN;

function session(now: Date = new Date()): string {
  const s = mintOperatorSession({ now, env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

/**
 * One session with the first character of its signature changed, so the bytes
 * always differ. Both come from the same mint: comparing two mints could hand
 * back the valid cookie untouched (issue #624).
 */
function tamperedSession(): string {
  const valid = session();
  const at = valid.indexOf(".") + 1;
  const tampered = `${valid.slice(0, at)}${valid[at] === "A" ? "B" : "A"}${valid.slice(at + 1)}`;
  expect(tampered).not.toBe(valid);
  return tampered;
}

beforeEach(() => {
  shared.cookie = undefined;
  shared.accountCookie = undefined;
  shared.returnHeader = undefined;
  shared.notFoundCalls = 0;
  shared.unauthorizedCalls = 0;
  process.env.OPS_TOKEN = TOKEN;
});

afterEach(() => {
  if (originalToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = originalToken;
});

describe("requireOperator", () => {
  it("admits a request carrying a valid signed session", async () => {
    shared.cookie = session();
    await expect(requireOperator()).resolves.toBeUndefined();
    expect(shared.notFoundCalls).toBe(0);
  });

  it("404s a request with no cookie at all", async () => {
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s the retired raw-token cookie shape, even carrying the right token", async () => {
    shared.cookie = TOKEN;
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s a tampered signature", async () => {
    shared.cookie = tamperedSession();
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s an expired session", async () => {
    shared.cookie = session(new Date(Date.now() - 13 * 60 * 60 * 1000));
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s an empty cookie value", async () => {
    shared.cookie = "";
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s every request when OPS_TOKEN is unset, including one presenting a session minted before", async () => {
    shared.cookie = session();
    delete process.env.OPS_TOKEN;
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("never offers the sign-in screen to a request the middleware did not mark as a page GET", async () => {
    // Every refusal above ran with no return header: a POST, PUT or any
    // other method to a page path, which keeps today's 404 (#195 acceptance 3).
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.unauthorizedCalls).toBe(0);
  });

  it("reads the header and cookie names the middleware and the account session actually use", () => {
    expect(OPS_RETURN_HEADER).toBe("x-cr-ops-return");
    expect(ACCOUNT_SESSION_COOKIE).toBe("nl_account_session");
  });

  it("reads the cookie this module actually sets", () => {
    // Guards the mock above against drifting from the real cookie name: if
    // OPS_SESSION_COOKIE is renamed and the mock is not, every assertion here
    // would pass for the wrong reason.
    expect(OPS_SESSION_COOKIE).toBe("nl_ops_session");
  });
});

/**
 * Issue #195: a signed-out GET of an ops page gets the sign-in screen
 * (`unauthorized()`, rendered by `src/app/control/unauthorized.tsx`) instead
 * of the 404. Everything else keeps the 404.
 */
describe("requireOperator, the signed-out page GET (#195)", () => {
  const ACCOUNT_ID = "01234567-89ab-4def-8123-456789abcdef";

  it("a signed-out GET of an ops page gets the sign-in screen, not the 404", async () => {
    shared.returnHeader = "/ops/businesses";
    await expect(requireOperator()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;401");
    expect(shared.unauthorizedCalls).toBe(1);
    expect(shared.notFoundCalls).toBe(0);
  });

  it.each([
    ["no cookie", () => undefined],
    ["a tampered signature", tamperedSession],
    ["an expired session", () => session(new Date(Date.now() - 13 * 60 * 60 * 1000))],
    ["the retired raw-token shape", () => TOKEN],
    ["an empty value", () => ""],
  ])("treats %s as signed out", async (_label, cookie) => {
    shared.cookie = cookie();
    shared.returnHeader = "/ops";
    await expect(requireOperator()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;401");
    expect(shared.unauthorizedCalls).toBe(1);
  });

  it("a live session on a page GET is admitted, not shown the sign-in screen", async () => {
    shared.cookie = session();
    shared.returnHeader = "/ops/businesses";
    await expect(requireOperator()).resolves.toBeUndefined();
    expect(shared.unauthorizedCalls).toBe(0);
    expect(shared.notFoundCalls).toBe(0);
  });

  it.each(["https://evil.example/ops", "//evil.example/ops", "/account", "/ops\\evil", ""])(
    "an unsafe return header (%j) keeps the 404",
    async (value) => {
      shared.returnHeader = value;
      await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
      expect(shared.unauthorizedCalls).toBe(0);
    },
  );

  it("a signed-in customer who is not an operator keeps today's 404 (acceptance 4)", async () => {
    shared.accountCookie = ACCOUNT_ID;
    shared.returnHeader = "/ops/businesses";
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.unauthorizedCalls).toBe(0);
    expect(shared.notFoundCalls).toBe(1);
  });

  it("a malformed account cookie is not a session: the visitor is signed out", async () => {
    shared.accountCookie = "../../etc/passwd";
    shared.returnHeader = "/ops";
    await expect(requireOperator()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;401");
  });

  it("an operator who also holds a customer session is admitted", async () => {
    shared.cookie = session();
    shared.accountCookie = ACCOUNT_ID;
    shared.returnHeader = "/ops";
    await expect(requireOperator()).resolves.toBeUndefined();
  });

  it("an unset OPS_TOKEN with a page GET shows the sign-in screen, which reveals nothing the form does not", async () => {
    shared.cookie = session();
    delete process.env.OPS_TOKEN;
    shared.returnHeader = "/ops";
    await expect(requireOperator()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;401");
  });
});
