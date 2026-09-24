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
  notFoundCalls: 0,
}));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    shared.notFoundCalls += 1;
    throw new Error("NEXT_NOT_FOUND");
  },
}));

// Imported after the `vi.mock` calls for readability only: Vitest hoists them
// above every import in this file, so this binding already sees the fakes.
import { requireOperator } from "./require-operator";

const TOKEN = "o".repeat(OPS_TOKEN_MIN_LENGTH);
const originalToken = process.env.OPS_TOKEN;

function session(now: Date = new Date()): string {
  const s = mintOperatorSession({ now, env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

beforeEach(() => {
  shared.cookie = undefined;
  shared.notFoundCalls = 0;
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
    const v = session();
    shared.cookie = `${v.slice(0, -1)}${v.endsWith("A") ? "B" : "A"}`;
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

  it("reads the cookie this module actually sets", () => {
    // Guards the mock above against drifting from the real cookie name: if
    // OPS_SESSION_COOKIE is renamed and the mock is not, every assertion here
    // would pass for the wrong reason.
    expect(OPS_SESSION_COOKIE).toBe("nl_ops_session");
  });
});
