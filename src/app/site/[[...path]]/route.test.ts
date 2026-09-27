import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { saveProspect } from "@/app/_lib/sites/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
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

async function seedProspect(slug: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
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
    expect(await missing.text()).toContain("Page not found");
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
