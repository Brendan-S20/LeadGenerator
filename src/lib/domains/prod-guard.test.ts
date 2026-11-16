import { afterEach, describe, expect, it, vi } from "vitest";
import { LIVE_PROJECT_REF, ProductionTestEnvError } from "@/lib/env/prod-guard";
import { clearDomainCache, resolveCustomDomain } from "./resolve";
import { clearPublishedCache, resolvePublishedTenant } from "./published";

// The middleware's two direct Supabase RPC lookups read SUPABASE_URL and the
// service-role key themselves, outside readDbConfig. Under vitest they refuse
// the live project and any unanswered request to a hosted host before it
// leaves (#96, #223, PR #230 re-review). Fabricated values only.
const FAKE_HOSTED_URL = "https://abcdefghijklmnopqrst.supabase.co";
const FAKE_KEY = "sb_secret_fake-not-a-key-0123456789abcdef";
const hostedEnv = { DATA_BACKEND: "postgres", SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_KEY };
const liveEnv = { ...hostedEnv, SUPABASE_URL: `https://${LIVE_PROJECT_REF}.supabase.co` };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearDomainCache();
  clearPublishedCache();
});

const lookups = [
  { name: "resolveCustomDomain", run: (deps: Parameters<typeof resolveCustomDomain>[1]) => resolveCustomDomain("example-roofing.com", deps), answer: "example-roofing" },
  { name: "resolvePublishedTenant", run: (deps: Parameters<typeof resolvePublishedTenant>[1]) => resolvePublishedTenant("example-roofing", deps), answer: "live" },
] as const;

describe.each(lookups)("$name under vitest", ({ run, answer }) => {
  it("refuses the live project ref even with an injected fetch, and sends nothing", async () => {
    const injected = vi.fn(async () => new Response(JSON.stringify(answer)));
    await expect(run({ env: liveEnv, fetch: injected })).rejects.toThrow(ProductionTestEnvError);
    expect(injected).not.toHaveBeenCalled();
  });

  it("refuses a hosted URL through the real fetch, and through a pass-through spy, before it leaves", async () => {
    await expect(run({ env: hostedEnv })).rejects.toThrow(ProductionTestEnvError);
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(run({ env: hostedEnv })).rejects.toThrow(ProductionTestEnvError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("still answers through an injected fetch or a mocked global, the way its own tests run", async () => {
    const injected = vi.fn(async () => new Response(JSON.stringify(answer)));
    await expect(run({ env: hostedEnv, fetch: injected })).resolves.toBe(answer);
    expect(injected).toHaveBeenCalledTimes(1);
    clearDomainCache();
    clearPublishedCache();
    const mocked = vi.fn(async () => new Response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", mocked);
    await expect(run({ env: hostedEnv })).resolves.toBe(answer);
    expect(mocked).toHaveBeenCalledTimes(1);
  });
});
