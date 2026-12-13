import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultBlogServeDeps, serveWithBlog } from "@/app/_lib/blog/serve";
import { composerView } from "./posts";
import { appBlogStore, appPostDeps } from "./posts-wiring";

/** Issue #686: the owner's drafting and approval screens use the posts tables in production. */

const SLUG = "brendan-test-roofing";

/** Postgres mode against a PostgREST stub that knows one tenant and holds no rows. */
function postgres(): string[] {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    urls.push(url);
    const rows = url.includes("/tenants?") ? { id: "00000000-0000-4000-8000-000000000001" } : [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubEnv("DATA_BACKEND", "postgres");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_testonly0000000000000000");
  vi.stubEnv("SOCIAL_POSTING_LIVE", "");
  vi.stubEnv("SOCIAL_TEST_SITES", "");
  return urls;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the posts and blog stores in postgres mode", () => {
  it("lets the composer read the posts tables for a site that is switched on", async () => {
    const urls = postgres();
    vi.stubEnv("SOCIAL_TEST_SITES", SLUG);
    const view = await composerView(SLUG, { ...appPostDeps(), gbp: null, record: async () => null });
    expect(view).toMatchObject({ kind: "ready", drafts: [], queued: [], history: [] });
    expect(urls.some((u) => u.includes("/social_posts?") && u.includes("tenant_id=eq."))).toBe(true);
  });

  it("lists the blog from its table for a site that is switched on", async () => {
    const urls = postgres();
    vi.stubEnv("SOCIAL_TEST_SITES", SLUG);
    expect(await appBlogStore()?.list(SLUG)).toEqual([]);
    expect(urls.some((u) => u.includes("/blog_posts?") && u.includes("tenant_id=eq."))).toBe(true);
  });

  it("reads nothing while posting is off", async () => {
    const urls = postgres();
    const deps = appPostDeps();
    expect(await composerView(SLUG, deps)).toEqual({ kind: "hidden" });
    expect(await serveWithBlog("<p>home</p>", SLUG, defaultBlogServeDeps())).toBe("<p>home</p>");
    expect(urls).toEqual([]);
  });

  it("has no store without database settings, so the screen shows its unavailable line", async () => {
    postgres();
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(appPostDeps().posts).toBeNull();
    expect(appBlogStore()).toBeNull();
  });
});
