import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { START_INTERNAL_HEADER } from "@/app/_lib/analytics/funnel";
import { middleware } from "./middleware";

/**
 * Issue #305: with JavaScript off the /start form posts to its own address and
 * no script adds the internal mark, so the middleware marks a POST to
 * `/start?internal=1` itself. Next carries an overridden request header to the
 * app as `x-middleware-request-<name>`.
 */

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
});

const MARK = `x-middleware-request-${START_INTERNAL_HEADER}`;

function post(path: string, method = "POST", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://customerready.app${path}`), { method, headers: { host: "customerready.app", ...headers } });
}

describe("/start internal mark from the address (#305)", () => {
  it("a POST to /start?internal=1 reaches the start page carrying the mark", async () => {
    for (const path of ["/start?internal=1", "/start?utm_source=x&internal=1"]) {
      const res = await middleware(post(path));
      expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname, path).toBe("/control/start");
      expect(res.headers.get(MARK), path).toBe("1");
    }
  });

  it("no mark without ?internal=1, for another value, another method or another path", async () => {
    for (const [path, method] of [
      ["/start", "POST"],
      ["/start?internal=0", "POST"],
      ["/start?internal=true", "POST"],
      ["/start?internal=1", "GET"],
      ["/?internal=1", "POST"],
      ["/claim?internal=1", "POST"],
    ] as const) {
      const res = await middleware(post(path, method));
      expect(res.headers.get(MARK), `${method} ${path}`).toBeNull();
    }
  });

  it("a client-sent mark is dropped, never passed through", async () => {
    for (const path of ["/start", "/", "/ops/businesses"]) {
      const res = await middleware(post(path, "POST", { [START_INTERNAL_HEADER]: "1" }));
      expect(res.headers.get(MARK), path).toBeNull();
      expect(res.headers.get("x-middleware-override-headers") ?? "", path).not.toContain(START_INTERNAL_HEADER);
    }
  });

  it("a client-sent mark on /start?internal=1 is replaced by the middleware's own", async () => {
    const res = await middleware(post("/start?internal=1", "POST", { [START_INTERNAL_HEADER]: "0" }));
    expect(res.headers.get(MARK)).toBe("1");
  });
});
