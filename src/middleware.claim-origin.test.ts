import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "./middleware";

/** Issue #900: the claim form posted without script arrives with `Origin: null`. */

/** The `origin` the app receives: the middleware's override, or the browser's own header. */
async function originSeen(path: string, headers: Record<string, string>, method = "POST"): Promise<string | null> {
  const req = new NextRequest(`https://customerready.app${path}`, { method, headers: { host: "customerready.app", ...headers } });
  const res = await middleware(req);
  return res.headers.get("x-middleware-override-headers") ? res.headers.get("x-middleware-request-origin") : req.headers.get("origin");
}

const NULL_SAME = { origin: "null", "sec-fetch-site": "same-origin" };

describe("the claim form's no-script post", () => {
  it("reaches the action with this host as its origin", async () => {
    expect(await originSeen("/claim/some-shop?k=t", NULL_SAME)).toBe("https://customerready.app");
  });

  it.each(["cross-site", "same-site", "none"])("is left alone when the browser says %s", async (site) => {
    expect(await originSeen("/claim/some-shop", { origin: "null", "sec-fetch-site": site })).toBe("null");
  });

  it("is left alone without Sec-Fetch-Site, off the claim page, and for a named origin", async () => {
    expect(await originSeen("/claim/some-shop", { origin: "null" })).toBe("null");
    expect(await originSeen("/account", NULL_SAME)).toBe("null");
    expect(await originSeen("/claim/some-shop", { origin: "https://evil.example", "sec-fetch-site": "same-origin" })).toBe("https://evil.example");
  });
});
