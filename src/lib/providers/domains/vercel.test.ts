import { describe, expect, it, vi } from "vitest";
import { vercelDomainProvider } from "./vercel";
import { DomainProviderError } from "./types";

const TOKEN = "vercel-token-that-must-not-leak";
const env = { VERCEL_API_TOKEN: TOKEN, VERCEL_PROJECT_ID: "prj_1", VERCEL_TEAM_ID: "team_1" };

function routes(map: Record<string, { status: number; body: unknown }>) {
  return vi.fn(async (url: string, init: RequestInit) => {
    const key = `${init.method} ${new URL(url).pathname}`;
    const hit = map[key];
    if (!hit) return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    return new Response(JSON.stringify(hit.body), { status: hit.status });
  });
}

const config = (misconfigured: boolean) => ({
  status: 200,
  body: { misconfigured, recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }], recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns.com." }] },
});

const NOW = new Date("2026-10-17T21:00:00.000Z");
const YEAR = 365 * 24 * 3_600_000;
const cert = (cns: string[], expiresAt = NOW.getTime() + YEAR) => ({ id: `cert_${cns[0]}`, cns, expiresAt, autoRenew: true });
const certs = (list: unknown[]) => ({ status: 200, body: { certs: list, pagination: { count: list.length, next: null, prev: null } } });

/** Verified and configured at both names, with this certificate list. */
function verifiedWith(list: unknown[]) {
  return routes({
    "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
    "GET /v6/domains/example.com/config": config(false),
    "GET /v6/domains/www.example.com/config": config(false),
    "GET /v8/certs": certs(list),
  });
}

describe("vercelDomainProvider", () => {
  it("refuses to run without a token or project, and says so without a value", async () => {
    const f = vi.fn();
    const p = vercelDomainProvider({ env: { VERCEL_PROJECT_ID: "prj_1" }, fetch: f as unknown as typeof fetch });
    await expect(p.attach("example.com")).rejects.toMatchObject({ kind: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  describe("environment names (#95)", () => {
    const removeOk = () => routes({ "DELETE /v9/projects/prj_1/domains/www.example.com": { status: 200, body: {} }, "DELETE /v9/projects/prj_1/domains/example.com": { status: 200, body: {} } });
    const seen = (f: ReturnType<typeof routes>) =>
      f.mock.calls.map(([u, init]) => ({ url: new URL(String(u)), auth: new Headers(init.headers).get("authorization") }));

    it("reads the HOSTING_VERCEL_* names", async () => {
      const f = removeOk();
      const hosting = { HOSTING_VERCEL_TOKEN: TOKEN, HOSTING_VERCEL_PROJECT_ID: "prj_1", HOSTING_VERCEL_TEAM_ID: "team_1" };
      await vercelDomainProvider({ env: hosting, fetch: f as unknown as typeof fetch }).remove("example.com");
      const calls = seen(f);
      expect(calls).toHaveLength(2);
      for (const c of calls) {
        expect(c.auth).toBe(`Bearer ${TOKEN}`);
        expect(c.url.pathname.startsWith("/v9/projects/prj_1/")).toBe(true);
        expect(c.url.searchParams.get("teamId")).toBe("team_1");
      }
    });

    it("still reads the old VERCEL_* names when the new ones are unset or blank", async () => {
      const f = removeOk();
      const old = { ...env, HOSTING_VERCEL_TOKEN: " ", HOSTING_VERCEL_PROJECT_ID: "" };
      await vercelDomainProvider({ env: old, fetch: f as unknown as typeof fetch }).remove("example.com");
      for (const c of seen(f)) {
        expect(c.auth).toBe(`Bearer ${TOKEN}`);
        expect(c.url.pathname.startsWith("/v9/projects/prj_1/")).toBe(true);
        expect(c.url.searchParams.get("teamId")).toBe("team_1");
      }
    });

    it("the HOSTING_VERCEL_* value wins when both are set", async () => {
      const f = removeOk();
      const both = {
        HOSTING_VERCEL_TOKEN: TOKEN,
        HOSTING_VERCEL_PROJECT_ID: "prj_1",
        HOSTING_VERCEL_TEAM_ID: "team_new",
        VERCEL_API_TOKEN: "old-token",
        VERCEL_PROJECT_ID: "prj_old",
        VERCEL_TEAM_ID: "team_old",
      };
      await vercelDomainProvider({ env: both, fetch: f as unknown as typeof fetch }).remove("example.com");
      for (const c of seen(f)) {
        expect(c.auth).toBe(`Bearer ${TOKEN}`);
        expect(c.url.pathname.startsWith("/v9/projects/prj_1/")).toBe(true);
        expect(c.url.searchParams.get("teamId")).toBe("team_new");
      }
    });

    it("missing is not_configured, names the HOSTING_VERCEL_* vars and calls nothing", async () => {
      const f = vi.fn();
      const p = vercelDomainProvider({ env: { HOSTING_VERCEL_TEAM_ID: "team_1" }, fetch: f as unknown as typeof fetch });
      const err = await p.check("example.com").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DomainProviderError);
      expect(err).toMatchObject({ kind: "not_configured" });
      expect((err as Error).message).toContain("HOSTING_VERCEL_TOKEN");
      expect((err as Error).message).toContain("HOSTING_VERCEL_PROJECT_ID");
      expect(f).not.toHaveBeenCalled();
    });
  });

  it("attaches apex then www, and reports the records and a TXT verification", async () => {
    const f = routes({
      "POST /v10/projects/prj_1/domains": { status: 200, body: { name: "example.com", verified: false } },
      "GET /v9/projects/prj_1/domains/example.com": {
        status: 200,
        body: { name: "example.com", verified: false, verification: [{ type: "TXT", domain: "_vercel.example.com", value: "vc-domain-verify=abc" }] },
      },
      "GET /v6/domains/example.com/config": config(true),
      "GET /v6/domains/www.example.com/config": config(true),
    });
    const state = await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).attach("example.com");
    expect(state.status).toBe("verifying");
    expect(state.ssl).toBe("pending");
    expect(state.records).toEqual([
      { type: "A", name: "@", value: "76.76.21.21" },
      { type: "CNAME", name: "www", value: "cname.vercel-dns.com" },
      { type: "TXT", name: "_vercel", value: "vc-domain-verify=abc" },
    ]);
    const bodies = f.mock.calls.filter(([, i]) => i.method === "POST").map(([, i]) => JSON.parse(String(i.body)));
    expect(bodies).toEqual([{ name: "example.com" }, { name: "www.example.com", redirect: "example.com", redirectStatusCode: 308 }]);
    for (const [url, init] of f.mock.calls) {
      expect(String(url)).toContain("teamId=team_1");
      expect(String(url)).not.toContain(TOKEN);
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("verified and configured is the only verified", async () => {
    const f = verifiedWith([]);
    expect((await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch, now: () => NOW }).check("example.com")).status).toBe("verified");
    const g = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
      "GET /v6/domains/example.com/config": config(true),
      "GET /v6/domains/www.example.com/config": config(false),
    });
    expect((await vercelDomainProvider({ env, fetch: g as unknown as typeof fetch }).check("example.com")).status).toBe("misconfigured");
  });

  it("www misconfigured is a fix too, and the CNAME is the one Vercel recommends for www itself", async () => {
    const f = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
      "GET /v6/domains/example.com/config": config(false),
      "GET /v6/domains/www.example.com/config": {
        status: 200,
        body: { misconfigured: true, recommendedIPv4: [], recommendedCNAME: [{ rank: 2, value: "cname.vercel-dns.com." }, { rank: 1, value: "d1a2b3c4.vercel-dns-017.com." }] },
      },
    });
    const state = await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).check("example.com");
    expect(state.status).toBe("misconfigured");
    expect(state.records).toEqual([
      { type: "A", name: "@", value: "76.76.21.21" },
      { type: "CNAME", name: "www", value: "d1a2b3c4.vercel-dns-017.com" },
    ]);
    // No certificate read while the records are wrong: Vercel cannot issue one yet.
    expect(f.mock.calls.some(([u]) => new URL(String(u)).pathname === "/v8/certs")).toBe(false);
  });

  it("SSL is issued only when a current cert names the apex and www", async () => {
    const check = (list: unknown[]) => vercelDomainProvider({ env, fetch: verifiedWith(list) as unknown as typeof fetch, now: () => NOW }).check("example.com");
    expect((await check([cert(["example.com", "www.example.com"])])).ssl).toBe("issued");
    expect((await check([cert(["example.com"]), cert(["*.example.com"])])).ssl).toBe("issued");
    expect((await check([cert(["EXAMPLE.com."]), cert(["www.example.com"])])).ssl).toBe("issued");
    // Apex only, www still waiting.
    expect((await check([cert(["example.com"])])).ssl).toBe("pending");
    // A wildcard never covers the apex.
    expect((await check([cert(["*.example.com"])])).ssl).toBe("pending");
    // Someone else's names.
    expect((await check([cert(["notexample.com", "www.notexample.com"]), cert(["sub.example.com"])])).ssl).toBe("pending");
    expect((await check([])).ssl).toBe("pending");
  });

  it("SSL failed is an expired apex cert with no current one; an unstated expiry never counts as issued", async () => {
    const check = (list: unknown[]) => vercelDomainProvider({ env, fetch: verifiedWith(list) as unknown as typeof fetch, now: () => NOW }).check("example.com");
    expect((await check([cert(["example.com", "www.example.com"], NOW.getTime() - 1)])).ssl).toBe("failed");
    expect((await check([cert(["example.com", "www.example.com"], NOW.getTime() - 1), cert(["example.com", "www.example.com"])])).ssl).toBe("issued");
    expect((await check([{ cns: ["example.com", "www.example.com"], expiration: "2026-01-01T00:00:00.000Z" }])).ssl).toBe("failed");
    expect((await check([{ cns: ["example.com", "www.example.com"], expiration: "2027-06-01T00:00:00.000Z" }])).ssl).toBe("issued");
    expect((await check([{ cns: ["example.com", "www.example.com"] }])).ssl).toBe("pending");
  });

  it("reads the certificate list page by page with the team id, and a malformed list is unavailable", async () => {
    const pages: unknown[] = [
      { certs: [cert(["other.com"])], pagination: { next: 1700000000000 } },
      { certs: [cert(["example.com", "www.example.com"])], pagination: { next: null } },
    ];
    let page = 0;
    const base = verifiedWith([]);
    const f = vi.fn(async (url: string, init: RequestInit) => {
      if (new URL(url).pathname === "/v8/certs") return new Response(JSON.stringify(pages[page++]), { status: 200 });
      return base(url, init);
    });
    expect((await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch, now: () => NOW }).check("example.com")).ssl).toBe("issued");
    const certUrls = f.mock.calls.map(([u]) => new URL(String(u))).filter((u) => u.pathname === "/v8/certs");
    expect(certUrls.map((u) => [u.searchParams.get("teamId"), u.searchParams.get("limit"), u.searchParams.get("until")])).toEqual([
      ["team_1", "100", null],
      ["team_1", "100", "1700000000000"],
    ]);
    for (const [u] of f.mock.calls) expect(String(u)).not.toContain(TOKEN);

    const bad = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
      "GET /v6/domains/example.com/config": config(false),
      "GET /v6/domains/www.example.com/config": config(false),
      "GET /v8/certs": { status: 200, body: { certs: [{ cns: "example.com" }] } },
    });
    await expect(vercelDomainProvider({ env, fetch: bad as unknown as typeof fetch }).check("example.com")).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("a domain held by another project is taken", async () => {
    const f = routes({ "POST /v10/projects/prj_1/domains": { status: 409, body: { error: { code: "domain_already_in_use" } } } });
    await expect(vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).attach("example.com")).rejects.toMatchObject({ kind: "taken" });
  });

  // An attach that fails part way: what it added comes off, what was already there stays.
  const deletes = (f: ReturnType<typeof routes>) => f.mock.calls.filter(([, i]) => i.method === "DELETE").map(([u]) => new URL(String(u)).pathname);
  const posted = (apex: number, www: number) => {
    const answers = [apex, www];
    const base = routes({ "GET /v9/projects/prj_1/domains/example.com": { status: 200, body: { name: "example.com", verified: false } } });
    return vi.fn(async (url: string, init: RequestInit) => {
      if (init.method !== "POST") return base(url, init);
      const status = answers.shift()!;
      return new Response(JSON.stringify(status < 300 ? { name: "x", verified: false } : { error: { code: status === 409 ? "domain_already_in_use" : "internal_error" } }), { status });
    }) as unknown as ReturnType<typeof routes>;
  };
  const attach = (f: unknown) => vercelDomainProvider({ env, fetch: f as typeof fetch }).attach("example.com");

  it("takes the apex off again when www cannot be added", async () => {
    const f = posted(200, 500);
    await expect(attach(f)).rejects.toMatchObject({ kind: "unavailable" });
    expect(deletes(f)).toEqual(["/v9/projects/prj_1/domains/example.com"]);
  });

  it("takes both off when the read after adding them fails", async () => {
    // GET for the project domain answers, the DNS config does not.
    const f = posted(200, 200);
    await expect(attach(f)).rejects.toMatchObject({ kind: "unavailable" });
    expect(deletes(f)).toEqual(["/v9/projects/prj_1/domains/www.example.com", "/v9/projects/prj_1/domains/example.com"]);
  });

  it("leaves a name that was already on the project", async () => {
    const f = posted(409, 500);
    await expect(attach(f)).rejects.toMatchObject({ kind: "unavailable" });
    expect(deletes(f)).toEqual([]);
  });

  it("a malformed answer is unavailable, never a pass", async () => {
    const f = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { nope: true } },
      "GET /v9/projects/prj_1/domains/example.com": { status: 200, body: { verified: "yes" } },
    });
    await expect(vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).check("example.com")).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("a transport error never carries the token", async () => {
    const f = vi.fn(async () => {
      throw new Error(`socket closed for Bearer ${TOKEN}`);
    });
    const err = await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).check("example.com").catch((e) => e);
    expect(err).toBeInstanceOf(DomainProviderError);
    expect(String(err.message)).not.toContain(TOKEN);
    expect(JSON.stringify(err)).not.toContain(TOKEN);
  });

  it("remove treats a 404 as already gone", async () => {
    const f = routes({});
    await expect(vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).remove("example.com")).resolves.toBeUndefined();
    expect(f.mock.calls.map(([u, i]) => `${i.method} ${new URL(String(u)).pathname}`)).toEqual([
      "DELETE /v9/projects/prj_1/domains/www.example.com",
      "DELETE /v9/projects/prj_1/domains/example.com",
    ]);
  });
});
