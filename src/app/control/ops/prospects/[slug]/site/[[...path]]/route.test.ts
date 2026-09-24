import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPS_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { makeOpsFixture, writeProspect, writeSite, type OpsFixture } from "@/app/_lib/ops/testing";
import { isGenerating, readFailure, readStoredSite } from "@/app/_lib/sites/store";

/**
 * The operator's stored-site view at its enforcement point: the route handler
 * called the way Next calls it. This route sits outside the ops layout, so
 * the gate here is the only gate, and these refusal tests do not get skipped:
 * a stored site carries a prospect's phone and street.
 *
 * `requestSite` is replaced with a spy that fails the test if anything calls
 * it: viewing must never generate.
 */

const generateCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/app/_lib/sites/generate", () => ({
  requestSite: () => {
    generateCalls.count += 1;
    throw new Error("the ops site view must never generate");
  },
}));

import { GET } from "./route";

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const ENV_KEYS = ["OPS_TOKEN", "NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"] as const;
const saved: Record<string, string | undefined> = {};

const PAGES = {
  "/": '<!doctype html><html><body><nav><a href="/">Home</a><a href="/about">About</a></nav><h1>Acme Roofing</h1></body></html>',
  "/about": '<!doctype html><html><body><a href="/">Home</a><h1>About Acme Roofing</h1></body></html>',
};

let fixture: OpsFixture;

beforeEach(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  fixture = makeOpsFixture();
  process.env.OPS_TOKEN = TOKEN;
  process.env.NORTHLIGHT_PROSPECTS_DIR = fixture.roots.prospectsRoot;
  process.env.NORTHLIGHT_SITES_DIR = fixture.roots.sitesRoot;
  generateCalls.count = 0;
  await writeProspect(fixture.roots, "acme-roofing");
  await writeSite(fixture.roots, "acme-roofing", { pages: PAGES });
  await writeProspect(fixture.roots, "waiting-roofing");
});

afterEach(() => {
  expect(generateCalls.count).toBe(0);
  fixture.cleanup();
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function get(slug: string, path: string[] | undefined, cookie?: string) {
  const suffix = path && path.length > 0 ? `/${path.join("/")}` : "";
  const req = new NextRequest(`http://localhost/control/ops/prospects/${slug}/site${suffix}`, {
    headers: cookie === undefined ? {} : { cookie: `${OPS_COOKIE}=${cookie}` },
  });
  return GET(req, { params: Promise.resolve(path === undefined ? { slug } : { slug, path }) });
}

function expectUnpublishedHeaders(res: Response): void {
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(res.headers.get("cache-control")).toBe("no-store, private");
}

describe("ops site view gate", () => {
  it("404s without the operator cookie, for a slug with a ready site", async () => {
    const res = await get("acme-roofing", undefined);
    expect(res.status).toBe(404);
    expectUnpublishedHeaders(res);
    expect(await res.text()).not.toContain("Acme Roofing");
  });

  it("404s with a wrong token", async () => {
    const res = await get("acme-roofing", undefined, `${TOKEN.slice(0, -1)}X`);
    expect(res.status).toBe(404);
    expectUnpublishedHeaders(res);
  });

  it("404s when OPS_TOKEN is unset, even presenting the old token", async () => {
    delete process.env.OPS_TOKEN;
    const res = await get("acme-roofing", ["about"], TOKEN);
    expect(res.status).toBe(404);
    expectUnpublishedHeaders(res);
    expect(await res.text()).not.toContain("Acme Roofing");
  });

  it("404s a slug that is not a slug, the same refusal", async () => {
    const res = await get("..", undefined, TOKEN);
    expect(res.status).toBe(404);
    expectUnpublishedHeaders(res);
  });
});

describe("ops site view content", () => {
  it("serves the stored home page with links re-rooted, noindex, no-store and sandboxed", async () => {
    const res = await get("acme-roofing", undefined, TOKEN);
    expect(res.status).toBe(200);
    expectUnpublishedHeaders(res);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("sandbox");
    const body = await res.text();
    expect(body).toContain("<h1>Acme Roofing</h1>");
    expect(body).toContain('<a href="/ops/prospects/acme-roofing/site/about">About</a>');
  });

  it("serves every other stored path", async () => {
    const res = await get("acme-roofing", ["about"], TOKEN);
    expect(res.status).toBe(200);
    expectUnpublishedHeaders(res);
    expect(await res.text()).toContain("About Acme Roofing");

    const missing = await get("acme-roofing", ["nope"], TOKEN);
    expect(missing.status).toBe(404);
    expectUnpublishedHeaders(missing);
  });

  it("says so in plain text when no ready site exists, and generates nothing", async () => {
    const res = await get("waiting-roofing", undefined, TOKEN);
    expect(res.status).toBe(404);
    expectUnpublishedHeaders(res);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toContain("No ready site is stored for waiting-roofing");

    const storeRoots = { prospectsRoot: fixture.roots.prospectsRoot, sitesRoot: fixture.roots.sitesRoot };
    expect(await readStoredSite("waiting-roofing", storeRoots)).toBeNull();
    expect(await readFailure("waiting-roofing", storeRoots)).toBeNull();
    expect(await isGenerating("waiting-roofing", storeRoots)).toBe(false);
  });
});
