import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { pageNotFoundHtml, pendingPageHtml, retryLaterPageHtml } from "@/app/_lib/sites/pages";
import { saveProspect } from "@/app/_lib/sites/store";
import { LEAD_FORM_INERT_OPEN } from "@/lib/schemas/lead";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { GET } from "./route";

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");

let dir: string;

// Either backend, per DATA_BACKEND for the run: a fresh fake Db per test in
// postgres mode (ADR-0017). The prospect is seeded through the store.
useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_PROSPECTS_DIR;
  delete process.env.NORTHLIGHT_SITES_DIR;
});

function vandenbergFacts(): BusinessFacts {
  return BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
}

async function seedProspect(slug: string): Promise<void> {
  const facts = vandenbergFacts();
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  await saveProspect({ slug, facts, proof });
}

function request(host: string, path: string, slug: string | null): NextRequest {
  const headers = new Headers({ host, "x-northlight-host": host });
  if (slug) headers.set("x-northlight-slug", slug);
  return new NextRequest(new URL(`http://${host}${path}`), { headers });
}

function params(segments: string[]): { params: Promise<{ path?: string[] }> } {
  return { params: Promise.resolve({ path: segments.length ? segments : undefined }) };
}

describe("/site, no prospect record", () => {
  it("renders the existing 404-with-explanation, unchanged", async () => {
    const res = await GET(request("ghost.customerready.app", "/", "ghost"), params([]));
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("This preview is not available");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

describe("/site, generate on request", () => {
  it("generates on the first request and serves identical bytes on the second", async () => {
    await seedProspect("vandenberg-roofing");
    const host = "vandenberg-roofing.customerready.app";

    const first = await GET(request(host, "/", "vandenberg-roofing"), params([]));
    expect([200, 200]).toContain(first.status); // ready, or pending (see below)
    const firstBody = await first.text();

    let body = firstBody;
    if (first.status === 200 && firstBody.includes("Your preview is being built")) {
      // Fixture replay is fast enough that this branch is not expected to be
      // taken, but the contract allows it: retry until the stored site lands.
      let ready = false;
      for (let i = 0; i < 20 && !ready; i += 1) {
        const res = await GET(request(host, "/", "vandenberg-roofing"), params([]));
        const text = await res.text();
        if (!text.includes("Your preview is being built")) {
          body = text;
          ready = true;
        } else {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
      expect(ready).toBe(true);
    }

    expect(body).toContain("Vandenberg Roofing");
    expect(body).toContain("CustomerReady Preview");

    const second = await GET(request(host, "/", "vandenberg-roofing"), params([]));
    expect(second.status).toBe(200);
    const secondBody = await second.text();
    expect(secondBody).toBe(body);
  });

  it("serves a nested page from the same generated site", async () => {
    await seedProspect("vandenberg-roofing");
    const host = "vandenberg-roofing.customerready.app";
    // Prime generation via the home page first.
    await GET(request(host, "/", "vandenberg-roofing"), params([]));
    let res = await GET(request(host, "/roof-repair", "vandenberg-roofing"), params(["roof-repair"]));
    for (let i = 0; i < 20 && (await res.clone().text()).includes("being built"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      res = await GET(request(host, "/roof-repair", "vandenberg-roofing"), params(["roof-repair"]));
    }
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Roof Repair");
  });

  it("404s a path that is not one of the site's pages", async () => {
    await seedProspect("vandenberg-roofing");
    const host = "vandenberg-roofing.customerready.app";
    let res = await GET(request(host, "/", "vandenberg-roofing"), params([]));
    for (let i = 0; i < 20 && (await res.clone().text()).includes("being built"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      res = await GET(request(host, "/", "vandenberg-roofing"), params([]));
    }
    const missing = await GET(
      request(host, "/does-not-exist", "vandenberg-roofing"),
      params(["does-not-exist"]),
    );
    expect(missing.status).toBe(404);
    const body = await missing.text();
    expect(body).toContain("Page not found");
    // Issue #811: the way back to the home page that does exist, and no other change to the answer.
    // Issue #903: above it, the call link for this site's own number.
    const { phone } = vandenbergFacts();
    expect(body.match(/<a\b[^>]*>[^<]*<\/a>/g)).toEqual([
      `<a href="tel:+1${phone!.replace(/\D/g, "").slice(-10)}">Call ${phone}</a>`,
      '<a href="/">Back to the site</a>',
    ]);
    expect(body).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(missing.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(missing.headers.get("content-security-policy")).toContain("script-src 'none'");
  });

  it("links nowhere when there is no home page to go back to, nor from the pending and retry pages (#811)", () => {
    for (const html of [pageNotFoundHtml(), pendingPageHtml(), retryLaterPageHtml()]) expect(html).not.toMatch(/<a\b/);
  });
});

describe("the Page not found call link (issue #903)", () => {
  const header = (digits: string, shown: string) => `<header><a class="hcall" href="tel:+1${digits}">${shown}</a></header>`;

  it("calls the number in that site's own header, in the words the other pages use", () => {
    const one = pageNotFoundHtml(header("3135550148", "(313) 555-0148"));
    const two = pageNotFoundHtml(header("7345550199", "(734) 555-0199"));
    expect(one).toContain('<a href="tel:+13135550148">Call (313) 555-0148</a>');
    expect(two).toContain('<a href="tel:+17345550199">Call (734) 555-0199</a>');
    expect(two).not.toContain("555-0148");
  });

  it("stays as it was for a home page with no number, and with no home page", () => {
    const without = pageNotFoundHtml("<header><nav></nav></header>");
    expect(without).not.toContain("tel:");
    expect(without.match(/<a\b/g)).toHaveLength(1);
    expect(pageNotFoundHtml()).not.toMatch(/tel:|<a\b/);
  });

  it("keeps the renderer's escaping and never lifts markup or a number from the page body", () => {
    const escaped = "(313) 555-0148 &quot;&lt;script&gt;x&lt;/script&gt; &amp;";
    const html = pageNotFoundHtml(header("3135550148", escaped));
    expect(html).toContain(`<a href="tel:+13135550148">Call ${escaped}</a>`);
    expect(html).not.toContain("<script");
    expect(pageNotFoundHtml('<p><a href="tel:+19995550100">(999) 555-0100</a></p>')).not.toContain("tel:");
    expect(pageNotFoundHtml('<a class="hcall" href="tel:+1313\" onclick=\"x">n</a>')).not.toContain("onclick");
  });
});

describe("/site, no slug", () => {
  it("fails closed with the refusal 404, noindex and no-store", async () => {
    const res = await GET(request("vandenbergroofing.com", "/", null), params([]));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.text();
    expect(body).toContain("This preview is not available");
    // The host must not be echoed back: a 404 says nothing about whether this
    // deployment knows the host.
    expect(body).not.toContain("vandenbergroofing.com");
    expect(body).not.toContain("Tenant renderer");
  });
});

/**
 * Security review 2026-09-28, M1: the tenant site document runs no script, so
 * it is served under a policy that lets none run. These pin the header on
 * every answer and that the rendered document needs nothing the policy
 * refuses, so the policy cannot quietly break a page.
 */
describe("/site, content security policy (M1)", () => {
  const SLOW = 60_000;

  function directives(res: Response): Map<string, string> {
    const csp = res.headers.get("content-security-policy") ?? "";
    return new Map(
      csp
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const [name, ...rest] = d.split(/\s+/);
          return [name as string, rest.join(" ")] as const;
        }),
    );
  }

  async function readyHome(slug: string): Promise<Response> {
    const host = `${slug}.customerready.app`;
    let res = await GET(request(host, "/", slug), params([]));
    for (let i = 0; i < 40 && (await res.clone().text()).includes("being built"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      res = await GET(request(host, "/", slug), params([]));
    }
    return res;
  }

  it(
    "a served page carries script-src 'none', object-src 'none', base-uri 'none' and a closed default",
    async () => {
      await seedProspect("vandenberg-roofing");
      const res = await readyHome("vandenberg-roofing");
      expect(res.status).toBe(200);
      const d = directives(res);
      expect(d.get("script-src")).toBe("'none'");
      expect(d.get("object-src")).toBe("'none'");
      expect(d.get("base-uri")).toBe("'none'");
      expect(d.get("default-src")).toBe("'none'");
      expect(d.get("frame-ancestors")).toBe("'none'");
      expect(d.get("form-action")).toBe("'none'");
      expect(d.get("font-src")).toBe("'self'");
      expect(d.get("img-src")).toBe("'self'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    },
    SLOW,
  );

  it(
    "the document needs nothing the policy refuses: only ld+json scripts, no handlers, fonts and images on its own origin",
    async () => {
      await seedProspect("vandenberg-roofing");
      const html = await (await readyHome("vandenberg-roofing")).text();
      const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => m[1] ?? "");
      expect(scripts.length).toBeGreaterThan(0);
      for (const attrs of scripts) expect(attrs).toMatch(/type="application\/ld\+json"/);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/<(?:iframe|object|embed)\b/i);
      // ADR-0028: the one form a served page may carry is the stored inert lead
      // form (the sentinel opening: no action, a disabled fieldset), and on
      // this non-live response the policy keeps form-action 'none'.
      const markup = html.replace(/<style\b[\s\S]*?<\/style>/gi, "");
      const forms = (markup.match(/<form\b/gi) ?? []).length;
      expect(markup.split(LEAD_FORM_INERT_OPEN).length - 1).toBe(forms);
      expect(markup).not.toMatch(/\s(?:action|formaction)\s*=/i);
      expect(markup).not.toContain('data-nl-lead="live"');
      expect(html).not.toMatch(/<link\b[^>]*rel="stylesheet"/i);
      // Every load position is root relative: /_fonts for fonts, /_media for images.
      // A bare fragment such as url(#grain-1) names an element in this document
      // (the theme grain filter) and fetches nothing; every other url() is a load.
      const cssUrls = [...html.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1] ?? "");
      for (const u of cssUrls.filter((v) => v.startsWith("#"))) expect(u).toMatch(/^#[a-z0-9-]+$/);
      const fontUrls = cssUrls.filter((v) => !v.startsWith("#"));
      expect(fontUrls.length).toBeGreaterThan(0);
      for (const u of fontUrls) expect(u).toMatch(/^\/_fonts\/[0-9a-f]{64}\.woff2$/);
      for (const m of html.matchAll(/<link\b[^>]*rel="preload"[^>]*href="([^"]+)"/g)) expect(m[1]).toMatch(/^\/_fonts\//);
      for (const m of html.matchAll(/\ssrc="([^"]+)"/g)) expect(m[1]).toMatch(/^\/(?!\/)/);
    },
    SLOW,
  );

  it("the refusal, missing-page and no-slug answers carry the same policy", async () => {
    const none = await GET(request("ghost.customerready.app", "/", "ghost"), params([]));
    const noSlug = await GET(request("vandenbergroofing.com", "/", null), params([]));
    for (const res of [none, noSlug]) {
      expect(directives(res).get("script-src")).toBe("'none'");
      expect(directives(res).get("default-src")).toBe("'none'");
    }
  });
});

/**
 * Security review H1 (platform A): the claim page requires the preview share
 * token, and a stored page cannot carry it, so the preview response adds the
 * visitor's own verified cookie to this slug's two claim links.
 */
describe("/site, claim links carry the visitor's share token (H1)", () => {
  const SLOW = 60_000;
  const SECRET = "0123456789abcdef0123456789abcdef";
  let savedSecret: string | undefined;

  beforeEach(() => {
    savedSecret = process.env.PREVIEW_SHARE_SECRET;
    process.env.PREVIEW_SHARE_SECRET = SECRET;
  });
  afterEach(() => {
    if (savedSecret === undefined) delete process.env.PREVIEW_SHARE_SECRET;
    else process.env.PREVIEW_SHARE_SECRET = savedSecret;
  });

  async function home(slug: string, cookie: string | null): Promise<string> {
    const host = `${slug}.customerready.app`;
    const make = () => {
      const r = request(host, "/", slug);
      return cookie === null ? r : new NextRequest(r.url, { headers: new Headers([...r.headers.entries(), ["cookie", `${PREVIEW_COOKIE}=${cookie}`]]) });
    };
    let res = await GET(make(), params([]));
    for (let i = 0; i < 40 && (await res.clone().text()).includes("being built"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      res = await GET(make(), params([]));
    }
    expect(res.status).toBe(200);
    return res.text();
  }

  it(
    "the preview's claim link and its #report twin carry the cookie's token; nothing else changes",
    async () => {
      await seedProspect("vandenberg-roofing");
      const token = await mintPreviewToken("vandenberg-roofing");
      const plain = await home("vandenberg-roofing", null);
      const withToken = await home("vandenberg-roofing", token);
      const claims = [...withToken.matchAll(/href="([^"]*\/claim\/vandenberg-roofing[^"]*)"/g)].map((m) => m[1]);
      expect(claims.length).toBe(2);
      expect(claims[0]).toMatch(new RegExp(`/claim/vandenberg-roofing\\?k=${token.replace(/[.]/g, "\\.")}$`));
      expect(claims[1]).toMatch(new RegExp(`/claim/vandenberg-roofing\\?k=${token.replace(/[.]/g, "\\.")}#report$`));
      // The only difference from the stored bytes is the two query strings.
      expect(withToken.split(`?k=${token}`).join("")).toBe(plain);
    },
    SLOW,
  );

  it(
    "a cookie that is not url safe is never written into the document",
    async () => {
      await seedProspect("vandenberg-roofing");
      const plain = await home("vandenberg-roofing", null);
      expect(await home("vandenberg-roofing", 'x"><b>')).toBe(plain);
    },
    SLOW,
  );
});
