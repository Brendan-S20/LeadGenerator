import { afterEach, describe, expect, it, vi } from "vitest";
import { clearPublishedCache, isPublicTenant, NEGATIVE_TTL_MS, PUBLISH_TEST_MODE_ALLOWED, resolvePublishedTenant } from "./published";

/** ADR-0034: the edge lookup for a published subdomain. */

const ENV = { DATA_BACKEND: "postgres", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-key" };

function fetchAnswering(answers: Record<string, unknown>, calls: string[] = []) {
  return vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://proj.supabase.co/rest/v1/rpc/resolve_published_tenant");
    const { p_slug } = JSON.parse(String(init.body)) as { p_slug: string };
    calls.push(p_slug);
    if (p_slug === "broken-roofing") return new Response("{}", { status: 503 });
    return new Response(JSON.stringify(p_slug in answers ? answers[p_slug] : null), { status: 200 });
  }) as unknown as typeof fetch;
}

afterEach(() => clearPublishedCache());

describe("resolvePublishedTenant", () => {
  it("answers the plan mode the function returns, and null for anything else", async () => {
    const f = fetchAnswering({ "alpha-roofing": "live", "test-roofing": "test", "odd-roofing": "yes" });
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f })).toBe("live");
    expect(await resolvePublishedTenant("test-roofing", { env: ENV, fetch: f })).toBe("test");
    expect(await resolvePublishedTenant("odd-roofing", { env: ENV, fetch: f })).toBeNull();
    expect(await resolvePublishedTenant("nobody-roofing", { env: ENV, fetch: f })).toBeNull();
    expect(await resolvePublishedTenant("broken-roofing", { env: ENV, fetch: f })).toBeNull();
  });

  it("never asks outside postgres mode, without a key, or for a malformed slug", async () => {
    const calls: string[] = [];
    const f = fetchAnswering({ "alpha-roofing": "live" }, calls);
    expect(await resolvePublishedTenant("alpha-roofing", { env: { DATA_BACKEND: "files" }, fetch: f })).toBeNull();
    expect(await resolvePublishedTenant("alpha-roofing", { env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: "" }, fetch: f })).toBeNull();
    expect(await resolvePublishedTenant("alpha-roofing", { env: { ...ENV, SUPABASE_URL: "http://proj.supabase.co" }, fetch: f })).toBeNull();
    expect(await resolvePublishedTenant("A", { env: ENV, fetch: f })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a yes is never cached: an unpublish is seen on the very next request (ADR-0001)", async () => {
    const answers: Record<string, unknown> = { "alpha-roofing": "live" };
    const calls: string[] = [];
    const f = fetchAnswering(answers, calls);
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f })).toBe("live");
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f })).toBe("live");
    answers["alpha-roofing"] = null;
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f })).toBeNull();
    expect(calls).toEqual(["alpha-roofing", "alpha-roofing", "alpha-roofing"]);
  });

  it("a no is kept for the negative window only, and an error is never kept", async () => {
    const answers: Record<string, unknown> = {};
    const calls: string[] = [];
    const f = fetchAnswering(answers, calls);
    let now = 1_000;
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f, now: () => now })).toBeNull();
    answers["alpha-roofing"] = "live";
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f, now: () => now })).toBeNull();
    now += NEGATIVE_TTL_MS + 1;
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f, now: () => now })).toBe("live");
    expect(calls).toEqual(["alpha-roofing", "alpha-roofing"]);

    await resolvePublishedTenant("broken-roofing", { env: ENV, fetch: f, now: () => now });
    await resolvePublishedTenant("broken-roofing", { env: ENV, fetch: f, now: () => now });
    expect(calls.filter((c) => c === "broken-roofing")).toHaveLength(2);
  });

  it("a 4xx (0032 not applied) is kept as a miss, so previews do not pay a failed call each time", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push((JSON.parse(String(init.body)) as { p_slug: string }).p_slug);
      return new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 });
    }) as unknown as typeof fetch;
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f, now: () => 0 })).toBeNull();
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f, now: () => 1 })).toBeNull();
    expect(calls).toEqual(["alpha-roofing"]);
  });

  it("a thrown fetch is null", async () => {
    const f = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    expect(await resolvePublishedTenant("alpha-roofing", { env: ENV, fetch: f })).toBeNull();
  });
});

describe("isPublicTenant", () => {
  it("serves a live plan, and a test plan only while the constant allows it (false as committed)", async () => {
    expect(PUBLISH_TEST_MODE_ALLOWED).toBe(false);
    const f = fetchAnswering({ "alpha-roofing": "live", "test-roofing": "test" });
    expect(await isPublicTenant("alpha-roofing", { env: ENV, fetch: f })).toBe(true);
    expect(await isPublicTenant("test-roofing", { env: ENV, fetch: f })).toBe(false);
    expect(await isPublicTenant("test-roofing", { env: ENV, fetch: f, allowTestMode: true })).toBe(true);
    expect(await isPublicTenant("nobody-roofing", { env: ENV, fetch: f })).toBe(false);
  });
});
