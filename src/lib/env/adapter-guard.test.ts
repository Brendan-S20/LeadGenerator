import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { scratchAvailability } from "@/app/_lib/testing/scratch-postgres";
import { createDbClient } from "@/lib/providers/db/client";
import { readDbConfig } from "@/lib/providers/db/guard";
import { storageHttp } from "@/lib/providers/storage/http";
import {
  assertDbConfigSafeUnderTest,
  assertTestRequestSafe,
  isUnderVitest,
  jwtProjectRef,
  LIVE_PROJECT_REF,
  ProductionTestEnvError,
} from "./prod-guard";

// Fabricated values only. No real project URL, no real key. The "live" JWT
// below is unsigned junk whose payload merely carries the ref claim.
const FAKE_HOSTED_URL = "https://abcdefghijklmnopqrst.supabase.co";
const FAKE_SECRET = "sb_secret_fake-not-a-key-0123456789abcdef";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const fakeJwt = (ref: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase", ref, role: "service_role" })}.fakesig`;

afterEach(() => vi.unstubAllGlobals());

describe("the adapter-level guard holds under any vitest config (#96, #223, PR #230 review)", () => {
  it("knows it is under vitest from VITEST, which vitest sets in every worker", () => {
    expect(isUnderVitest()).toBe(true);
    expect(isUnderVitest({})).toBe(false);
    expect(isUnderVitest({ VITEST: "true" })).toBe(true);
  });

  it("readDbConfig refuses the live project under vitest: the ref in the URL, or the key's JWT ref claim", () => {
    expect(jwtProjectRef(fakeJwt(LIVE_PROJECT_REF))).toBe(LIVE_PROJECT_REF);
    expect(() => readDbConfig({ SUPABASE_URL: `https://${LIVE_PROJECT_REF}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET })).toThrow(ProductionTestEnvError);
    expect(() => readDbConfig({ SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: fakeJwt(LIVE_PROJECT_REF) })).toThrow(ProductionTestEnvError);
    // Outside vitest the same values pass this check (the app's own rules still apply).
    expect(() => assertDbConfigSafeUnderTest(FAKE_HOSTED_URL, fakeJwt(LIVE_PROJECT_REF), {})).not.toThrow();
  });

  it("readDbConfig still accepts a fabricated hosted URL, which adapter tests pair with a stubbed fetch", () => {
    expect(readDbConfig({ SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET }).url).toBe(FAKE_HOSTED_URL);
    expect(() => readDbConfig({ SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: fakeJwt("abcdefghijklmnopqrst") })).not.toThrow();
  });

  it("the refusal names variables only", () => {
    try {
      readDbConfig({ SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: fakeJwt(LIVE_PROJECT_REF) });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain("SUPABASE_SERVICE_ROLE_KEY");
      expect((e as Error).message).not.toContain("fakesig");
      expect((e as Error).message).not.toContain(LIVE_PROJECT_REF);
    }
  });

  it("a hosted request is allowed only when the test answers it: an injected fetch, or a global vitest mock with an implementation", () => {
    const real = globalThis.fetch;
    const hosted = `${FAKE_HOSTED_URL}/rest/v1/tenants`;
    const answer = async () => new Response("[]");
    // Refused: the real fetch, injected or by fallback; a custom domain is no different.
    expect(() => assertTestRequestSafe(hosted, real)).toThrow(ProductionTestEnvError);
    expect(() => assertTestRequestSafe(hosted, undefined)).toThrow(ProductionTestEnvError);
    expect(() => assertTestRequestSafe("https://db.custom-domain.example/rest/v1/tenants", undefined)).toThrow(ProductionTestEnvError);
    // Allowed: loopback; an injected stub; a global mock with an implementation.
    expect(() => assertTestRequestSafe("http://127.0.0.1:54321/rest/v1/tenants", undefined)).not.toThrow();
    expect(() => assertTestRequestSafe(hosted, answer)).not.toThrow();
    expect(() => assertTestRequestSafe(hosted, vi.fn(answer))).not.toThrow();
    vi.stubGlobal("fetch", vi.fn(answer));
    expect(() => assertTestRequestSafe(hosted, undefined)).not.toThrow();
  });

  it("a pass-through spy or a plain wrapper on the global fetch does not count as answered (PR #230 re-review)", () => {
    const hosted = `${FAKE_HOSTED_URL}/rest/v1/tenants`;
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      // Fallback to the spied global, and the spy injected explicitly: both call the real fetch.
      expect(() => assertTestRequestSafe(hosted, undefined)).toThrow(ProductionTestEnvError);
      expect(() => assertTestRequestSafe(hosted, globalThis.fetch)).toThrow(ProductionTestEnvError);
    } finally {
      spy.mockRestore();
    }
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => real(input, init));
    expect(() => assertTestRequestSafe(hosted, undefined)).toThrow(ProductionTestEnvError);
  });

  it("the db client: a query to a hosted URL through the real fetch never sends", async () => {
    const { data, error } = await createDbClient({ env: { SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET }, maxAttempts: 1 })
      .from("tenants")
      .select("id");
    expect(data).toBeNull();
    expect(error?.message).toContain("Refusing to run tests");
  });

  it("the db client: the same query through a stubbed fetch goes to the stub", async () => {
    const stub = vi.fn(async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", stub);
    const { error } = await createDbClient({ env: { SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET }, maxAttempts: 1 }).from("tenants").select("id");
    expect(error).toBeNull();
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it("storage: the live key is refused as itself, and a hosted object request through the real fetch never sends", async () => {
    expect(() => storageHttp("stock", "stock", { env: { SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: fakeJwt(LIVE_PROJECT_REF) } })).toThrow(ProductionTestEnvError);
    const http = storageHttp("stock", "stock", { env: { SUPABASE_URL: FAKE_HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET }, maxAttempts: 1 });
    await expect(http.get({ op: "stock.get", key: "a/b.webp", rendition: "card", maxBytes: 10 } as never)).rejects.toThrow(ProductionTestEnvError);
  });

  it("scratch-postgres refuses a hosted or production database anywhere in the env, and passes a local stack", () => {
    const local = "postgresql://postgres@127.0.0.1:5432/postgres";
    expect(() => scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: local, SUPABASE_URL: FAKE_HOSTED_URL } as unknown as NodeJS.ProcessEnv)).toThrow(ProductionTestEnvError);
    expect(() => scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: local, DATABASE_URL: "postgresql://u:p@aws-0-us-east-1.pooler.supabase.com:6543/postgres" } as unknown as NodeJS.ProcessEnv)).toThrow(ProductionTestEnvError);
    expect(() => scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: local, DATA_BACKEND: "postgres", SUPABASE_URL: "https://db.example.com" } as unknown as NodeJS.ProcessEnv)).toThrow(ProductionTestEnvError);
    // The pg suites set DATA_BACKEND=postgres in-process and hand the client the stack's own URL.
    expect(scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: local, DATA_BACKEND: "postgres" } as unknown as NodeJS.ProcessEnv).ok).toBe(false);
    expect(scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: local } as unknown as NodeJS.ProcessEnv)).toEqual({ ok: false, reason: "NORTHLIGHT_POSTGREST_BIN is not set" });
    expect(scratchAvailability({ NORTHLIGHT_SCRATCH_PG_URL: "postgresql://postgres@/postgres?host=/tmp/pg" } as unknown as NodeJS.ProcessEnv).ok).toBe(false);
  });
});

describe("a throwaway vitest config with no global setup is still refused at the adapter", () => {
  const scratch = mkdtempSync(join(tmpdir(), "northlight-altcfg-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("runs the adapter canary under --config <alt> with a fabricated hosted SUPABASE_URL: the test runs, the db client and both domain lookups refuse", () => {
    const root = process.cwd();
    const config = join(scratch, "alt.vitest.config.mjs");
    // Same include and alias as the real config, and deliberately no globalSetup.
    writeFileSync(
      config,
      `export default { root: ${JSON.stringify(root)}, test: { environment: "node", include: ["src/**/*.test.ts"] }, ` +
        `resolve: { alias: { "@": ${JSON.stringify(join(root, "src"))} } }, esbuild: { jsx: "automatic" } };\n`,
    );
    const marker = join(scratch, "adapter-marker");
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? scratch,
      CI: "1",
      NO_COLOR: "1",
      DATA_BACKEND: "postgres",
      SUPABASE_URL: FAKE_HOSTED_URL,
      SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
      GUARD_ADAPTER_CANARY_MARKER: marker,
    } as unknown as NodeJS.ProcessEnv;
    const r = spawnSync(process.execPath, [join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", config, "src/test/guard-adapter-canary.test.ts"], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });
    const output = `${r.stdout}\n${r.stderr}`;
    // The global setup did not run (the alternate config has none), so the test ran...
    expect(output).not.toContain("this environment targets a production or hosted database");
    expect(r.status, output).toBe(0);
    // ...and the adapter refused the request before it left.
    expect(existsSync(marker)).toBe(true);
    expect(JSON.parse(readFileSync(marker, "utf8"))).toEqual({ db: true, customDomain: true, published: true });
    expect(output).not.toContain(FAKE_SECRET);
  }, 60_000);
});
