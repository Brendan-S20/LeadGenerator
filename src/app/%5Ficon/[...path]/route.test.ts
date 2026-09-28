import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { FAVICON_RESPONSE_HEADERS, faviconForPath, faviconPath } from "@/lib/design/favicon";
import { THEME_IDS } from "@/lib/design/themes";
import { ACCENTS, resolvePresentation } from "@/lib/design/variation";
import { GET } from "./route";

/**
 * `/_icon/v1/<theme>-<accent>-<initials>.svg`, BACKLOG 10c. Driven as Next
 * drives it after the middleware's pass-through: the catch-all parameter is
 * the segments after `/_icon`. Which hosts reach it is the middleware's test.
 */

function call(path: string, host = "vandenberg-roofing.customerready.app"): Promise<Response> {
  const req = new NextRequest(new URL(`http://${host}${path}`), { headers: { host } });
  const segments = path.replace(/^\/_icon\//, "").split("/");
  return GET(req, { params: Promise.resolve({ path: segments }) });
}

describe("GET /_icon/v1/<file>.svg", () => {
  it("serves the renderer's icon for every theme and accent, with the drawing's headers", async () => {
    for (const theme of THEME_IDS) {
      for (const option of ACCENTS[theme].options) {
        const path = faviconPath(resolvePresentation(theme, { theme, accent: option.id }), "Vandenberg Roofing");
        const res = await call(path);
        expect(res.status, path).toBe(200);
        for (const [k, v] of Object.entries(FAVICON_RESPONSE_HEADERS)) expect(res.headers.get(k), `${path} ${k}`).toBe(v);
        expect(await res.text()).toBe(faviconForPath(path));
      }
    }
  });

  it("answers the same bytes on every host and carries nothing tenant shaped", async () => {
    const path = "/_icon/v1/ironwood-" + ACCENTS.ironwood.defaultId + "-VR.svg";
    const a = await call(path, "vandenberg-roofing.customerready.app");
    const b = await call(path, "app.customerready.app");
    expect(await a.text()).toBe(await b.text());
    expect(a.headers.getSetCookie()).toEqual([]);
    expect(a.headers.get("x-northlight-slug")).toBeNull();
    expect(a.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("is a bare 404 for an unknown theme or a malformed name", async () => {
    for (const path of ["/_icon/v1/nosuchtheme-ember-VR.svg", "/_icon/v1/ironwood-ember-vr.svg", "/_icon/v2/ironwood-ember-VR.svg", "/_icon/v1/a/b.svg"]) {
      const res = await call(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});
