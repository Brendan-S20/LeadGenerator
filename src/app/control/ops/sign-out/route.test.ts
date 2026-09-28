import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mintOperatorSession, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { GET, POST } from "./route";

/**
 * Sign-out at its enforcement point. It clears the session cookie for a
 * signed-in operator and is the standard 404 for everyone else, which also
 * keeps it from being a cross-site target.
 */

const TOKEN = "s".repeat(OPS_TOKEN_MIN_LENGTH);
const saved = process.env.OPS_TOKEN;

beforeEach(() => {
  process.env.OPS_TOKEN = TOKEN;
});

afterEach(() => {
  if (saved === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved;
});

function session(): string {
  const s = mintOperatorSession({ env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

function postReq(cookie?: string): NextRequest {
  return new NextRequest("http://localhost/control/ops/sign-out", {
    method: "POST",
    headers: { host: "localhost:3000", ...(cookie === undefined ? {} : { cookie }) },
  });
}

function expectRefusal(res: Response): void {
  expect(res.status).toBe(404);
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.getSetCookie()).toEqual([]);
}

describe("POST /ops/sign-out", () => {
  it("clears the session cookie (expired, empty, same path) and lands on the sign-in form", async () => {
    const res = await POST(postReq(`${OPS_SESSION_COOKIE}=${session()}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/enter");
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith(`${OPS_SESSION_COOKIE}=`));
    expect(cleared).toMatch(new RegExp(`^${OPS_SESSION_COOKIE}=;`));
    expect(cleared).toMatch(/Max-Age=0/i);
    expect(cleared).toMatch(/Path=\/ops(;|$)/);
    expect(cleared).toMatch(/HttpOnly/i);
  });

  it("is the standard 404 without a valid session, including the retired raw-token cookie", async () => {
    expectRefusal(await POST(postReq()));
    expectRefusal(await POST(postReq(`${OPS_SESSION_COOKIE}=${TOKEN}`)));
    expectRefusal(await POST(postReq(`nl_ops=${TOKEN}`)));
  });
});

describe("GET /ops/sign-out", () => {
  it("is the standard 404, not a 405 that would confirm the path, with or without a session", () => {
    const getReq = (cookie?: string) =>
      new NextRequest("http://localhost/control/ops/sign-out", {
        headers: { host: "localhost:3000", ...(cookie === undefined ? {} : { cookie }) },
      });
    expectRefusal(GET(getReq()));
    expectRefusal(GET(getReq(`${OPS_SESSION_COOKIE}=${session()}`)));
  });
});
