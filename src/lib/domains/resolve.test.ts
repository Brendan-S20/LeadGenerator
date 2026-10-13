import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDomainCache, NEGATIVE_TTL_MS, POSITIVE_TTL_MS, resolveCustomDomain } from "./resolve";

const KEY = "service-role-key-for-tests";
const env = { DATA_BACKEND: "postgres", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: KEY };

function answer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

afterEach(() => clearDomainCache());

describe("resolveCustomDomain", () => {
  it("returns the slug the SQL function names, posting only the domain", async () => {
    const f = answer("vandenberg-roofing");
    expect(await resolveCustomDomain("example.com", { env, fetch: f })).toBe("vandenberg-roofing");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/rest/v1/rpc/resolve_custom_domain");
    expect(JSON.parse(String(init.body))).toEqual({ p_domain: "example.com" });
  });

  it("null from the function is a miss", async () => {
    expect(await resolveCustomDomain("example.com", { env, fetch: answer(null) })).toBeNull();
  });

  it.each([
    ["a 500", answer({ message: "boom" }, 500)],
    ["a malformed slug", answer("../other")],
    ["an object", answer({ slug: "x" })],
    ["a thrown fetch", vi.fn(async () => { throw new Error("network"); })],
  ])("fails closed on %s and does not cache it", async (_label, f) => {
    expect(await resolveCustomDomain("example.com", { env, fetch: f as unknown as typeof fetch })).toBeNull();
    const ok = answer("vandenberg-roofing");
    expect(await resolveCustomDomain("example.com", { env, fetch: ok })).toBe("vandenberg-roofing");
  });

  it("refuses without the postgres backend or credentials, without calling out", async () => {
    const f = answer("vandenberg-roofing");
    expect(await resolveCustomDomain("example.com", { env: { ...env, DATA_BACKEND: "files" }, fetch: f })).toBeNull();
    expect(await resolveCustomDomain("example.com", { env: { ...env, SUPABASE_SERVICE_ROLE_KEY: "" }, fetch: f })).toBeNull();
    expect(await resolveCustomDomain("example.com", { env: { ...env, SUPABASE_URL: "http://plain.example" }, fetch: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("caches hits and misses for their TTLs", async () => {
    let t = 1_000_000;
    const now = () => t;
    const hit = answer("vandenberg-roofing");
    await resolveCustomDomain("a.com", { env, fetch: hit, now });
    await resolveCustomDomain("a.com", { env, fetch: hit, now });
    expect(hit).toHaveBeenCalledTimes(1);
    t += POSITIVE_TTL_MS + 1;
    await resolveCustomDomain("a.com", { env, fetch: hit, now });
    expect(hit).toHaveBeenCalledTimes(2);

    const miss = answer(null);
    await resolveCustomDomain("b.com", { env, fetch: miss, now });
    await resolveCustomDomain("b.com", { env, fetch: miss, now });
    expect(miss).toHaveBeenCalledTimes(1);
    t += NEGATIVE_TTL_MS + 1;
    await resolveCustomDomain("b.com", { env, fetch: miss, now });
    expect(miss).toHaveBeenCalledTimes(2);
  });
});
