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

describe("vercelDomainProvider", () => {
  it("refuses to run without a token or project, and says so without a value", async () => {
    const f = vi.fn();
    const p = vercelDomainProvider({ env: { VERCEL_PROJECT_ID: "prj_1" }, fetch: f as unknown as typeof fetch });
    await expect(p.attach("example.com")).rejects.toMatchObject({ kind: "not_configured" });
    expect(f).not.toHaveBeenCalled();
  });

  it("attaches apex then www, and reports the records and a TXT verification", async () => {
    const f = routes({
      "POST /v10/projects/prj_1/domains": { status: 200, body: { name: "example.com", verified: false } },
      "GET /v9/projects/prj_1/domains/example.com": {
        status: 200,
        body: { name: "example.com", verified: false, verification: [{ type: "TXT", domain: "_vercel.example.com", value: "vc-domain-verify=abc" }] },
      },
      "GET /v6/domains/example.com/config": config(true),
    });
    const state = await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).attach("example.com");
    expect(state.status).toBe("verifying");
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
    const f = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
      "GET /v6/domains/example.com/config": config(false),
    });
    expect((await vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).check("example.com")).status).toBe("verified");
    const g = routes({
      "POST /v9/projects/prj_1/domains/example.com/verify": { status: 200, body: { name: "example.com", verified: true } },
      "GET /v6/domains/example.com/config": config(true),
    });
    expect((await vercelDomainProvider({ env, fetch: g as unknown as typeof fetch }).check("example.com")).status).toBe("misconfigured");
  });

  it("a domain held by another project is taken", async () => {
    const f = routes({ "POST /v10/projects/prj_1/domains": { status: 409, body: { error: { code: "domain_already_in_use" } } } });
    await expect(vercelDomainProvider({ env, fetch: f as unknown as typeof fetch }).attach("example.com")).rejects.toMatchObject({ kind: "taken" });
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
