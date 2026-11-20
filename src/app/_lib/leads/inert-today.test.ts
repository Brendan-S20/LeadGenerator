import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config as middlewareConfig, middleware } from "@/middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { PACK_IDS } from "@/lib/industry/packs";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { POST as leadRoutePost, GET as leadRouteGet } from "@/app/site/%5Flead/route";
import { GET as noticeRouteGet } from "@/app/site/%5Flead/privacy/route";
import { LEAD_FORM_INERT_OPEN, LEAD_PATH, SURFACE_HEADER } from "./contract";
import { leadFieldsFor } from "./fields";
import { defaultEligibilityDeps, leadFormState, surfaceOf, type LeadEligibilityDeps, type LeadSurface } from "./eligibility";
import { handleLeadPost } from "./handler";
import { serveWithLeadForm } from "./live-form";
import { inMemoryLeadStore } from "./store";
import { issueLeadToken } from "./token";
import { LIVE_TEST_ENV } from "./testing";
import { LEAD_NOTICE_ANCHOR } from "@/lib/render/lead-form";

/**
 * The brief's proof, LF5 and LF6 together: NO tenant state that exists today
 * exposes the endpoint or the form. Each layer is pinned on its own, so a
 * future change to one cannot open the door unnoticed:
 *
 *   1. the middleware marks every share-token tenant render and `/_lead`
 *      request `preview`, only its two published branches mark one `public`
 *      (`middleware.publish.test.ts`, `middleware.custom-domain.test.ts`),
 *      and a client's own surface header is replaced;
 *   2. the packs now declare forms (ADR-0028 decision 1), so the pack table
 *      alone no longer keeps a site inert: medical_dental and a held or
 *      area-less professional_b2b have none, every other pack has one, and
 *      what keeps them inert is the preview surface and the missing
 *      `Db.siteLeads`;
 *   3. across every tenant state, with every switch ON, a preview surface is
 *      inert: `/_lead` 404s before reading the body, and a served page keeps
 *      its inert form and `form-action 'none'`;
 *   4. the real `/_lead` route, with the switch fully on, 404s;
 *   5. on the control host `/_lead` is the plain refusal.
 */

const PREVIEW_SECRET = "0123456789abcdef0123456789abcdef";
const SLUG = "vandenberg-roofing";
const HOST = `${SLUG}.customerready.app`;
const saved = { ...process.env };

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = PREVIEW_SECRET;
});

afterEach(() => {
  for (const k of Object.keys(LIVE_TEST_ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function paid(slug: string, patch: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return { ...emptySubscription(slug), state: "active", live: true, ownerEmail: "o@example.com", publishedAt: "2026-09-30T00:00:00.000Z", ...patch };
}

type State = { name: string; slug?: string; deps: Partial<LeadEligibilityDeps> };

/** Every tenant state the product can be in, each with every switch on. */
const STATES: readonly State[] = [
  { name: "prospect preview, unclaimed", deps: { subscription: async (s) => emptySubscription(s), tenant: async () => ({ status: "preview", publishedAt: null }) } },
  { name: "claimed, unpaid", deps: { subscription: async (s) => paid(s, { state: "claimed", live: null, publishedAt: null }), tenant: async () => ({ status: "preview", publishedAt: null }) } },
  { name: "test-mode subscription", deps: { subscription: async (s) => paid(s, { live: false }) } },
  { name: "past_due", deps: { subscription: async (s) => paid(s, { state: "past_due" }) } },
  { name: "canceled", deps: { subscription: async (s) => paid(s, { state: "canceled" }), tenant: async () => ({ status: "closed", publishedAt: "2026-09-30T00:00:00.000Z" }) } },
  { name: "paid, never published", deps: { subscription: async (s) => paid(s, { publishedAt: null }), tenant: async () => ({ status: "publishing", publishedAt: null }) } },
  { name: "paused", deps: { tenant: async () => ({ status: "paused", publishedAt: "2026-09-30T00:00:00.000Z" }) } },
  { name: "sample", slug: "wendlecote-plumbing", deps: {} },
  { name: "medical_dental, live and paid", deps: { servedPack: async () => "medical_dental" } },
  { name: "professional_b2b law firm, live and paid", deps: { servedPack: async () => "professional_b2b", practiceArea: async () => "law" } },
  { name: "professional_b2b with no practice area, live and paid", deps: { servedPack: async () => "professional_b2b" } },
  { name: "live and paid, with a form, on today's only surface", deps: {} },
  { name: "live and paid auto_marine, with a form, on today's only surface", deps: { servedPack: async () => "auto_marine" } },
];

function deps(state: State, surface: LeadSurface): LeadEligibilityDeps {
  return {
    env: LIVE_TEST_ENV,
    // The worst case: the code constant on too (LL2-S1), so only the surface
    // and the other conditions hold the line.
    captureLive: true,
    noticeReady: () => true,
    surface,
    subscription: async (s) => paid(s),
    tenant: async () => ({ status: "live", publishedAt: "2026-09-30T00:00:00.000Z" }),
    servedPack: async () => "trades_replacement",
    practiceArea: async () => undefined,
    fieldsFor: (p, practiceArea) => leadFieldsFor(p, practiceArea === undefined ? {} : { practiceArea }),
    store: () => inMemoryLeadStore(),
    ...state.deps,
  };
}

const STORED_PAGE = `<!doctype html><html><body>${LEAD_FORM_INERT_OPEN}<input name="name"></fieldset></form></body></html>`;

describe("1. the middleware: every share-token tenant request is a preview surface", () => {
  it("a page render and a /_lead post on a tenant host carry surface=preview, replacing any the client sent", async () => {
    const token = await mintPreviewToken(SLUG);
    for (const [method, path] of [["GET", "/"], ["POST", LEAD_PATH]] as const) {
      const headers = new Headers({ host: HOST, cookie: `${PREVIEW_COOKIE}=${token}`, [SURFACE_HEADER]: "public" });
      const res = await middleware(new NextRequest(new URL(`http://${HOST}${path}`), { method, headers }));
      expect(res.headers.get("x-middleware-rewrite"), path).toContain(`/site${path}`);
      expect(res.headers.get(`x-middleware-request-${SURFACE_HEADER}`), path).toBe("preview");
    }
  });

  it("without the share token, /_lead on a tenant host is the plain 404 before anything is read", async () => {
    const res = await middleware(new NextRequest(new URL(`http://${HOST}${LEAD_PATH}`), { method: "POST", headers: { host: HOST } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("on the control host /_lead is the plain refusal, never rewritten into /control", async () => {
    const res = await middleware(new NextRequest(new URL(`http://localhost${LEAD_PATH}`), { method: "POST", headers: { host: "localhost" } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("only the middleware sets the surface, public only from the published flag", () => {
    const SRC = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) files.push(p);
      }
    };
    walk(SRC);
    const setters = files.filter((f) => readFileSync(f, "utf8").includes("SURFACE_HEADER"));
    expect(setters.map((f) => relative(process.cwd(), f)).sort()).toEqual(
      ["src/app/_lib/leads/contract.ts", "src/app/_lib/leads/eligibility.ts", "src/middleware.ts"].sort(),
    );
    const mw = readFileSync(join(SRC, "middleware.ts"), "utf8");
    // Exactly one setter, and it reads only the SQL rule's published flag.
    expect(mw.match(/forwarded\.set\(SURFACE_HEADER/g)).toHaveLength(1);
    expect(mw).toMatch(/forwarded\.set\(SURFACE_HEADER, opts\.published \? PUBLIC_SURFACE : PREVIEW_SURFACE\)/);
    expect(mw).not.toMatch(/SURFACE_HEADER,\s*"public"/);
  });
});

describe("2. the packs declare forms; the surface and the store are what keep them inert today", () => {
  it("every pack but medical_dental and apparel_print (no form until #178) has a form, so the pack table is not what holds the line", () => {
    for (const pack of PACK_IDS) {
      const fields = leadFieldsFor(pack, pack === "professional_b2b" ? { practiceArea: "accounting" } : {});
      expect(fields === null, pack).toBe(pack === "medical_dental" || pack === "apparel_print");
    }
  });

  it("with the constant off a published site's public request is inert, and with it on files mode still has no store", async () => {
    // LL2-S1: with the code constant off, the environment alone enables nothing.
    expect(await leadFormState(SLUG, { ...defaultEligibilityDeps("public", LIVE_TEST_ENV), captureLive: false })).toEqual({ live: false, reason: "disabled" });
    // With it on (the tree since issue #259), files mode still has no lead store.
    const d = { ...defaultEligibilityDeps("public", LIVE_TEST_ENV), captureLive: true, subscription: async (s: string) => paid(s) };
    expect(await leadFormState(SLUG, d)).toEqual({ live: false, reason: "no_store" });
  });
});

describe("3. every tenant state, every switch on, on a preview surface: inert", () => {
  for (const state of STATES) {
    it(state.name, async () => {
      const slug = state.slug ?? SLUG;
      const d = deps(state, "preview");
      const decided = await leadFormState(slug, d);
      expect(decided.live).toBe(false);

      // The endpoint: 404, body never read.
      const req = new Request(`http://${HOST}${LEAD_PATH}`, {
        method: "POST",
        body: new URLSearchParams({ nl_t: issueLeadToken(slug, LIVE_TEST_ENV.LEAD_FORM_SECRET, new Date(Date.now() - 60_000)), name: "Ana", phone: "6165550142" }).toString(),
        headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/x-www-form-urlencoded", "x-northlight-slug": slug },
      });
      const res = await handleLeadPost(req, {
        state: () => leadFormState(slug, d),
        now: () => new Date(),
        throttle: async () => ({ ok: true }),
        business: async () => ({ name: "Vandenberg Roofing", phone: "6165550100" }),
        log: () => undefined,
        noticeVersion: () => "n".repeat(64),
        // LF3: nothing is ever scheduled, so nothing can be sent, while the form is inert.
        schedule: () => {
          throw new Error("a lead_received send was scheduled for an inert form");
        },
        deliver: async () => {
          throw new Error("a lead_received send was attempted for an inert form");
        },
      });
      expect(res.status).toBe(404);
      expect(req.bodyUsed).toBe(false);

      // The served page: the stored inert form, form-action 'none'.
      const served = await serveWithLeadForm(STORED_PAGE, slug, d);
      expect(served.html).toBe(STORED_PAGE);
      expect(served.csp).toBe(TENANT_SITE_CSP);
      expect(served.csp).toContain("form-action 'none'");
      expect(served.html).not.toContain(`action="${LEAD_PATH}"`);
    });
  }

  it("the same live, paid, formed tenant on a public surface WOULD go live: the matrix is not vacuous", async () => {
    const d = deps({ name: "live", deps: {} }, "public");
    expect((await leadFormState(SLUG, d)).live).toBe(true);
    const served = await serveWithLeadForm(STORED_PAGE, SLUG, d);
    expect(served.html).toContain(`action="${LEAD_PATH}"`);
    expect(served.csp).toContain("form-action 'self'");
  });

  it("#268: an inert response drops the notice link (the notice 404s), a live one keeps it", async () => {
    const withNotice = STORED_PAGE.replace("</fieldset>", `<p>Consent.${LEAD_NOTICE_ANCHOR}</p></fieldset>`);
    const inert = await serveWithLeadForm(withNotice, SLUG, deps({ name: "live", deps: {} }, "preview"));
    expect(inert.html).not.toContain("/_lead/privacy");
    expect(inert.html).toContain("<p>Consent.</p>");
    const live = await serveWithLeadForm(withNotice, SLUG, deps({ name: "live", deps: {} }, "public"));
    expect(live.html).toContain(LEAD_NOTICE_ANCHOR);
  });
});

describe("4. the real /_lead route, switch fully on, today", () => {
  it("404s a well-formed post as the middleware would deliver it, and GET is 404", async () => {
    Object.assign(process.env, LIVE_TEST_ENV);
    const req = new NextRequest(new URL(`http://${HOST}/site${LEAD_PATH}`), {
      method: "POST",
      body: new URLSearchParams({ name: "Ana", phone: "6165550142" }).toString(),
      headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/x-www-form-urlencoded", "x-northlight-slug": SLUG, [SURFACE_HEADER]: "preview" },
    });
    const res = await leadRoutePost(req);
    expect(res.status).toBe(404);
    expect((await leadRouteGet()).status).toBe(404);
  });

  it("404s on the public surface in this test deployment, which has no lead store (files mode)", async () => {
    Object.assign(process.env, LIVE_TEST_ENV);
    const req = new NextRequest(new URL(`http://${HOST}/site${LEAD_PATH}`), {
      method: "POST",
      body: new URLSearchParams({ name: "Ana", phone: "6165550142" }).toString(),
      headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/x-www-form-urlencoded", "x-northlight-slug": SLUG, [SURFACE_HEADER]: "public" },
    });
    const res = await leadRoutePost(req);
    expect(res.status).toBe(404);
    expect(req.bodyUsed).toBe(false);
  });

  it("the privacy notice route 404s too, even with a client-claimed public surface", async () => {
    Object.assign(process.env, LIVE_TEST_ENV);
    for (const surface of ["preview", "public"]) {
      const req = new NextRequest(new URL(`http://${HOST}/site${LEAD_PATH}/privacy`), { headers: { host: HOST, "x-northlight-slug": SLUG, [SURFACE_HEADER]: surface } });
      expect((await noticeRouteGet(req)).status, surface).toBe(404);
    }
  });
});

describe("5. LF4 at the endpoint: even on a public surface, a held or area-less professional_b2b firm and medical_dental are refused", () => {
  const cases: Array<[string, Partial<LeadEligibilityDeps>]> = [
    ["law", { servedPack: async () => "professional_b2b", practiceArea: async () => "law" }],
    ["insurance", { servedPack: async () => "professional_b2b", practiceArea: async () => "insurance" }],
    ["financial_advice", { servedPack: async () => "professional_b2b", practiceArea: async () => "financial_advice" }],
    ["no practice area", { servedPack: async () => "professional_b2b", practiceArea: async () => undefined }],
    ["medical_dental", { servedPack: async () => "medical_dental" }],
  ];
  for (const [name, patch] of cases) {
    it(name, async () => {
      const d = deps({ name, deps: patch }, "public");
      expect(await leadFormState(SLUG, d)).toEqual({ live: false, reason: "no_form" });
      const req = new Request(`http://${HOST}${LEAD_PATH}`, {
        method: "POST",
        body: new URLSearchParams({ name: "Ana", phone: "6165550142" }).toString(),
        headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/x-www-form-urlencoded", "x-northlight-slug": SLUG },
      });
      const res = await handleLeadPost(req, {
        state: () => leadFormState(SLUG, d),
        now: () => new Date(),
        throttle: async () => ({ ok: true }),
        business: async () => ({ name: "Firm", phone: "6165550100" }),
        log: () => undefined,
        noticeVersion: () => "n".repeat(64),
        // LF3: nothing is ever scheduled, so nothing can be sent, while the form is inert.
        schedule: () => {
          throw new Error("a lead_received send was scheduled for an inert form");
        },
        deliver: async () => {
          throw new Error("a lead_received send was attempted for an inert form");
        },
      });
      expect(res.status).toBe(404);
      expect(req.bodyUsed).toBe(false);
      const served = await serveWithLeadForm(STORED_PAGE, SLUG, d);
      expect(served.csp).toBe(TENANT_SITE_CSP);
      expect(served.html).toBe(STORED_PAGE);
    });
  }

  it("an accounting firm on the same public surface would go live: the cases are not vacuous", async () => {
    const d = deps({ name: "accounting", deps: { servedPack: async () => "professional_b2b", practiceArea: async () => "accounting" } }, "public");
    expect((await leadFormState(SLUG, d)).live).toBe(true);
  });
});

describe("LL2-S2 groundwork: the surface header is the middleware's alone", () => {
  const matcher = () => new RegExp(`^${middlewareConfig.matcher[0]}$`);

  it("the middleware runs on every path a visitor could use to reach the renderer or /_lead, /site/* included", () => {
    const m = matcher();
    for (const path of ["/", "/contact", LEAD_PATH, `${LEAD_PATH}/privacy`, "/site", "/site/_lead", "/site/contact", "/site/%5Flead"]) {
      expect(m.test(path), path).toBe(true);
    }
  });

  it("a client-sent surface=public never survives, on any path, either host", async () => {
    const token = await mintPreviewToken(SLUG);
    const paths = ["/", LEAD_PATH, `${LEAD_PATH}/privacy`, "/site/_lead", "/site/contact"];
    for (const path of paths) {
      for (const [host, cookie] of [[HOST, `${PREVIEW_COOKIE}=${token}`], [HOST, ""], ["localhost", ""]] as const) {
        const headers = new Headers({ host, [SURFACE_HEADER]: "public" });
        if (cookie) headers.set("cookie", cookie);
        for (const method of ["GET", "POST"] as const) {
          const res = await middleware(new NextRequest(new URL(`http://${host}${path}`), { method, headers }));
          const forwarded = res.headers.get(`x-middleware-request-${SURFACE_HEADER}`);
          const where = `${method} ${host}${path}`;
          // Either refused outright, or rewritten with the header replaced by "preview".
          if (res.status === 404) continue;
          expect(forwarded, where).not.toBe("public");
          if (host === HOST) expect(forwarded, where).toBe("preview");
        }
      }
    }
  });

  it("a direct /site/* request never lands on the /_lead route or the bare renderer", async () => {
    const token = await mintPreviewToken(SLUG);
    const tenant = await middleware(
      new NextRequest(new URL(`http://${HOST}/site/_lead`), { method: "POST", headers: { host: HOST, cookie: `${PREVIEW_COOKIE}=${token}` } }),
    );
    // On a tenant host /site/_lead is just a page path: rewritten under /site again, never to /site/_lead.
    expect(tenant.headers.get("x-middleware-rewrite")).toContain("/site/site/_lead");
    const control = await middleware(new NextRequest(new URL("http://localhost/site/_lead"), { method: "POST", headers: { host: "localhost" } }));
    // On the control host it is a control path, under /control.
    expect(control.headers.get("x-middleware-rewrite")).toContain("/control/site/_lead");
  });

  it("the routes read the surface only through surfaceOf, which says public only for the exact middleware value", () => {
    const h = (v: string | null) => new Headers(v === null ? {} : { [SURFACE_HEADER]: v });
    expect(surfaceOf(h(null))).toBe("preview");
    // (Headers trims surrounding whitespace itself, so "public " is "public" by the platform's own rule.)
    for (const v of ["Public", "PUBLIC", "public,preview", "1", ""]) expect(surfaceOf(h(v)), v).toBe("preview");
    expect(surfaceOf(h("public"))).toBe("public");
  });
});
