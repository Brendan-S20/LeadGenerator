import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { FONT_FILES } from "@/lib/design/fonts/manifest";
import { FONT_DIR } from "@/lib/design/fonts/serve";
import { GET } from "./route";

/**
 * `/_fonts/<sha256>.woff2`, INV-30 B3. The handler is driven as Next drives it
 * after the middleware's pass-through: the route parameter is the last path
 * segment. Which hosts reach it is the middleware's test; this one pins what
 * the route answers.
 */

const SLOW = 60_000;

function call(file: string, host = "vandenberg-roofing.customerready.app"): Promise<Response> {
  const req = new NextRequest(new URL(`http://${host}/_fonts/${encodeURIComponent(file)}`), { headers: { host } });
  return GET(req, { params: Promise.resolve({ file }) });
}

describe("GET /_fonts/<hash>.woff2", () => {
  it(
    "serves every manifest file byte for byte, with the B3 headers",
    async () => {
      for (const f of FONT_FILES) {
        const res = await call(`${f.sha256}.woff2`);
        expect(res.status, f.path).toBe(200);
        expect(res.headers.get("content-type")).toBe("font/woff2");
        expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
        // Required, not optional: the ops site route's sandboxed document has
        // an opaque origin, so even a same-host font is a CORS fetch there.
        expect(res.headers.get("access-control-allow-origin")).toBe("*");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        const body = Buffer.from(await res.arrayBuffer());
        expect(res.headers.get("content-length")).toBe(String(body.length));
        expect(createHash("sha256").update(body).digest("hex")).toBe(f.sha256);
        expect(body.equals(readFileSync(join(FONT_DIR, f.path)))).toBe(true);
      }
    },
    SLOW,
  );

  it("carries nothing tenant shaped: no set-cookie, no tenant header, no no-store", async () => {
    const f = FONT_FILES[0]!;
    const res = await call(`${f.sha256}.woff2`);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get("x-northlight-slug")).toBeNull();
    expect(res.headers.get("x-northlight-host")).toBeNull();
    expect(res.headers.get("cache-control")).not.toContain("no-store");
  });

  it("is a bare 404 for a well formed hash that is not in the manifest", async () => {
    const res = await call(`${"0".repeat(64)}.woff2`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(await res.text()).toBe("Not found\n");
  });

  it("is a 404 for every other shape: case, extension, traversal, a licence or source file", async () => {
    const good = FONT_FILES[0]!;
    const bad = [
      `${good.sha256.toUpperCase()}.woff2`,
      `${good.sha256}.woff`,
      `${good.sha256}.woff2.map`,
      `${good.sha256}`,
      `${good.sha256.slice(1)}.woff2`,
      `../${good.path}`,
      good.path,
      "OFL.txt",
      "manifest.ts",
      "serve.ts",
      "..%2fmanifest.ts",
      "",
    ];
    for (const file of bad) {
      const res = await call(file);
      expect(res.status, file).toBe(404);
      expect(res.headers.get("content-type"), file).toBe("text/plain; charset=utf-8");
    }
  });
});
