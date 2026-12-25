import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DIRECTORY_DOMAIN } from "@/app/_lib/directory/brand";
import { isOwnDomain, ownerDomainInput } from "@/lib/domains/host";

/** Issue #125: the directory's own domain, off (what ships) and on (mocked). */

const flags = vi.hoisted(() => ({ DIRECTORY_LIVE: false, DIRECTORY_INDEXABLE: false }));
vi.mock("@/app/_lib/directory/flag", () => ({
  get DIRECTORY_LIVE() {
    return flags.DIRECTORY_LIVE;
  },
  get DIRECTORY_INDEXABLE() {
    return flags.DIRECTORY_INDEXABLE;
  },
}));

const { middleware } = await import("@/middleware");
const ORIGIN = `https://${DIRECTORY_DOMAIN}`;

function ask(host: string, path: string, method = "GET"): Promise<Response> {
  return middleware(new NextRequest(new URL(`https://${host}${path}`), { method, headers: new Headers({ host }) }));
}
const rewrite = (res: Response) => {
  const to = res.headers.get("x-middleware-rewrite");
  return to === null ? null : new URL(to).pathname + new URL(to).search;
};
function expectRefused(res: Response, label: string) {
  expect(res.status, label).toBe(404);
  expect(res.headers.get("x-middleware-rewrite"), label).toBeNull();
  expect(res.headers.get("x-robots-tag"), label).toBe("noindex, nofollow");
}

beforeEach(() => {
  flags.DIRECTORY_LIVE = false;
  flags.DIRECTORY_INDEXABLE = false;
});

describe("the directory's domain", () => {
  it("is ours: no customer can claim it, or any name under it", () => {
    for (const d of [DIRECTORY_DOMAIN, `www.${DIRECTORY_DOMAIN}`, `x.${DIRECTORY_DOMAIN}`]) {
      expect(isOwnDomain(d)).toBe(true);
      expect(ownerDomainInput(d)).toEqual({ ok: false, reason: "unavailable" });
    }
    expect(isOwnDomain(`not${DIRECTORY_DOMAIN}`)).toBe(false);
  });

  it("while off, every path is refused without a lookup, and the control host is unchanged", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    for (const host of [DIRECTORY_DOMAIN, `www.${DIRECTORY_DOMAIN}`]) {
      for (const path of ["/", "/roofing", "/b/oak-roofing", "/pros", "/account", "/favicon.ico"]) expectRefused(await ask(host, path), host + path);
    }
    expect(fetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    expect(rewrite(await ask("customerready.app", "/pros/roofing"))).toBe("/control/pros/roofing");
  });

  it("while on, serves only the directory's pages, noindex until indexing is on", async () => {
    flags.DIRECTORY_LIVE = true;
    const pages: Record<string, string> = {
      "/": "/control/pros",
      "/?trade=roofing&place=48104": "/control/pros?trade=roofing&place=48104",
      "/roofing": "/control/pros/roofing",
      "/roofing/ann-arbor": "/control/pros/roofing/ann-arbor",
      "/b/oak-roofing": "/control/pros/b/oak-roofing",
    };
    for (const [path, to] of Object.entries(pages)) {
      const res = await ask(DIRECTORY_DOMAIN, path);
      expect(rewrite(res), path).toBe(to);
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      expect(res.headers.get("x-frame-options"), path).toBe("DENY");
    }
    flags.DIRECTORY_INDEXABLE = true;
    expect((await ask(DIRECTORY_DOMAIN, "/")).headers.get("x-robots-tag")).toBeNull();
  });

  it("while on, reaches nothing else of ours", async () => {
    flags.DIRECTORY_LIVE = true;
    // One- and two-segment names stay under /control/pros, where an unknown trade is a 404.
    for (const path of ["/ops", "/ops/prospects", "/checkout/x", "/claim/oak-roofing", "/control/ops", "/site/index"]) {
      expect(rewrite(await ask(DIRECTORY_DOMAIN, path)), path).toBe(`/control/pros${path}`);
    }
    for (const path of ["/a/b/c", "/ops/", "/..%2fops", "/%2e%2e/ops", "/_cart", "/_checkout", "/_media/1/640.webp", "/robots.txt", "/sitemap.xml", "/pros/a/b/c", "/A"]) {
      const res = await ask(DIRECTORY_DOMAIN, path);
      const to = rewrite(res);
      if (to !== null) expect(to, path).toMatch(/^\/control\/pros(\/|$)/);
      else expect([308, 404], path).toContain(res.status);
    }
    for (const method of ["POST", "PUT", "DELETE"]) expectRefused(await ask(DIRECTORY_DOMAIN, "/", method), method);
  });

  it("while on, each page has one address", async () => {
    flags.DIRECTORY_LIVE = true;
    const moved = async (host: string, path: string) => {
      const res = await ask(host, path);
      expect(res.status, host + path).toBe(308);
      return res.headers.get("location");
    };
    expect(await moved(`www.${DIRECTORY_DOMAIN}`, "/roofing?x=1")).toBe(`${ORIGIN}/roofing?x=1`);
    expect(await moved(DIRECTORY_DOMAIN, "/pros")).toBe(`${ORIGIN}/`);
    expect(await moved(DIRECTORY_DOMAIN, "/pros/b/oak-roofing")).toBe(`${ORIGIN}/b/oak-roofing`);
    expect(await moved("customerready.app", "/pros?trade=roofing")).toBe(`${ORIGIN}/?trade=roofing`);
    expect(await moved("customerready.app", "/pros/roofing/ann-arbor")).toBe(`${ORIGIN}/roofing/ann-arbor`);
    expect(await moved(DIRECTORY_DOMAIN, "/account")).toBe("https://customerready.app/account");
    // A path that looks like another host is never a redirect target.
    for (const host of [DIRECTORY_DOMAIN, "customerready.app"]) {
      const res = await ask(host, "/pros//evil.example");
      expect(res.headers.get("location") ?? "", host).not.toContain("evil");
    }
  });

  it("while on, previews keep /pros and other hosts are untouched", async () => {
    flags.DIRECTORY_LIVE = true;
    expect(rewrite(await ask("localhost", "/pros/roofing"))).toBe("/control/pros/roofing");
    expect(rewrite(await ask("lead-generator-x.vercel.app", "/pros"))).toBe("/control/pros");
    expect(rewrite(await ask("customerready.app", "/prospects"))).toBe("/control/prospects");
    expectRefused(await ask(`x.${DIRECTORY_DOMAIN}`, "/"), "subdomain");
  });
});
