import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { targetsProductionDb } from "@/app/_lib/sites/prod-guard";
import { assertTestEnvIsSafe, LIVE_PROJECT_REF, ProductionTestEnvError, testEnvProductionHazards } from "./prod-guard";

// Fabricated values only. No real project URL, no real key.
const FAKE_PROD_URL = "https://abcdefghijklmnopqrst.supabase.co";
const FAKE_KEY = "fake-not-a-key";

describe("testEnvProductionHazards (#96, #223)", () => {
  it("refuses a prod-shaped URL in files mode and in postgres mode", () => {
    expect(() => assertTestEnvIsSafe({ DATA_BACKEND: "files", SUPABASE_URL: FAKE_PROD_URL })).toThrow(ProductionTestEnvError);
    expect(() => assertTestEnvIsSafe({ SUPABASE_URL: FAKE_PROD_URL })).toThrow(ProductionTestEnvError);
    expect(() => assertTestEnvIsSafe({ DATA_BACKEND: "postgres", SUPABASE_URL: FAKE_PROD_URL })).toThrow(ProductionTestEnvError);
  });

  it("checks every database URL variable, not only SUPABASE_URL", () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "DATABASE_URL", "POSTGRES_URL", "SUPABASE_DB_URL", "POSTGRES_URL_NON_POOLING", "PGHOST", "NORTHLIGHT_SCRATCH_PG_URL", "MY_OTHER_DATABASE_URL"]) {
      expect(testEnvProductionHazards({ DATA_BACKEND: "files", [name]: FAKE_PROD_URL }), name).toEqual([`${name} names a hosted Supabase or pooler host`]);
    }
    expect(testEnvProductionHazards({ DATABASE_URL: "postgresql://postgres.abcdefghijklmnopqrst:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres" })).toHaveLength(1);
    expect(testEnvProductionHazards({ PGHOST: "db.abcdefghijklmnopqrst.supabase.co" })).toHaveLength(1);
  });

  it("refuses the live ref anywhere in any variable, whatever the host", () => {
    expect(() => assertTestEnvIsSafe({ SUPABASE_URL: `http://127.0.0.1:54321/${LIVE_PROJECT_REF}` })).toThrow(ProductionTestEnvError);
    expect(() => assertTestEnvIsSafe({ DATA_BACKEND: "postgres", SUPABASE_URL: `http://proxy.local/${LIVE_PROJECT_REF}` })).toThrow(ProductionTestEnvError);
    expect(testEnvProductionHazards({ SOME_UNRELATED_NAME: `x-${LIVE_PROJECT_REF}-y` })).toEqual(["SOME_UNRELATED_NAME names the live project ref"]);
  });

  it("refuses postgres mode with a missing, unparseable or non-loopback SUPABASE_URL", () => {
    expect(testEnvProductionHazards({ DATA_BACKEND: "postgres" })).toEqual(["DATA_BACKEND is postgres and SUPABASE_URL is missing"]);
    expect(testEnvProductionHazards({ DATA_BACKEND: "postgres", SUPABASE_URL: "not a url" })).toHaveLength(1);
    expect(testEnvProductionHazards({ DATA_BACKEND: "postgres", SUPABASE_URL: "https://db.example.com" })).toHaveLength(1);
  });

  it("passes an empty env and a local scratch stack", () => {
    expect(testEnvProductionHazards({})).toEqual([]);
    expect(testEnvProductionHazards({ DATA_BACKEND: "files" })).toEqual([]);
    expect(testEnvProductionHazards({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: FAKE_KEY })).toEqual([]);
    expect(testEnvProductionHazards({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://localhost:3001" })).toEqual([]);
    expect(testEnvProductionHazards({ NORTHLIGHT_SCRATCH_PG_URL: "postgresql://postgres@/postgres?host=/tmp/pg" })).toEqual([]);
    expect(testEnvProductionHazards({ NORTHLIGHT_SCRATCH_PG_URL: "postgresql://postgres:pw@127.0.0.1:5432/postgres" })).toEqual([]);
  });

  it("names variables only, never a value", () => {
    let message = "";
    try {
      assertTestEnvIsSafe({ SUPABASE_URL: FAKE_PROD_URL, DATABASE_URL: `${FAKE_PROD_URL}/${FAKE_KEY}`, SUPABASE_SERVICE_ROLE_KEY: FAKE_KEY });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("SUPABASE_URL");
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("abcdefghijklmnopqrst");
    expect(message).not.toContain(FAKE_KEY);
  });
});

describe("the purge guard keeps its #96 semantics", () => {
  it("is unchanged: postgres plus hosted is production, files mode never is", () => {
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: FAKE_PROD_URL })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "not a url" })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: `http://proxy.local/${LIVE_PROJECT_REF}` })).toBe(true);
    expect(targetsProductionDb({ DATA_BACKEND: "files", SUPABASE_URL: FAKE_PROD_URL })).toBe(false);
    expect(targetsProductionDb({})).toBe(false);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://127.0.0.1:54321" })).toBe(false);
    expect(targetsProductionDb({ DATA_BACKEND: "postgres", SUPABASE_URL: "http://evil-supabase.co.local" })).toBe(false);
  });
});

describe("the vitest global setup aborts before any test file runs", () => {
  const scratch = mkdtempSync(join(tmpdir(), "northlight-guard-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  const vitestBin = join(process.cwd(), "node_modules/vitest/vitest.mjs");
  const canary = "src/test/guard-canary.test.ts";

  // A minimal env built from scratch: nothing from this process leaks into
  // the child, so the only database variables it sees are the fabricated ones.
  function runCanary(extra: Record<string, string>, marker: string) {
    const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? scratch, CI: "1", NO_COLOR: "1", GUARD_CANARY_MARKER: marker, ...extra };
    const started = Date.now();
    const result = spawnSync(process.execPath, [vitestBin, "run", canary], { cwd: process.cwd(), env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
    return { ...result, output: `${result.stdout}\n${result.stderr}`, ms: Date.now() - started };
  }

  it("a fabricated prod-shaped env in files mode exits non-zero, prints the guard, and the canary never runs", () => {
    const marker = join(scratch, "prod-marker");
    const r = runCanary({ DATA_BACKEND: "files", SUPABASE_URL: FAKE_PROD_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_KEY }, marker);
    expect(r.status).not.toBe(0);
    expect(r.output).toContain("Refusing to run tests");
    expect(r.output).toContain("SUPABASE_URL names a hosted Supabase or pooler host");
    expect(r.output).not.toContain("abcdefghijklmnopqrst");
    expect(r.output).not.toContain(FAKE_KEY);
    expect(r.output).toMatch(/Tests\s+no tests/);
    expect(existsSync(marker)).toBe(false);
  }, 60_000);

  it("the same in postgres mode", () => {
    const marker = join(scratch, "prod-pg-marker");
    const r = runCanary({ DATA_BACKEND: "postgres", SUPABASE_URL: FAKE_PROD_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_KEY }, marker);
    expect(r.status).not.toBe(0);
    expect(r.output).toContain("Refusing to run tests");
    expect(r.output).not.toContain(FAKE_KEY);
    expect(existsSync(marker)).toBe(false);
  }, 60_000);

  it("a safe env runs the same canary, so the result above is not vacuous", () => {
    const marker = join(scratch, "safe-marker");
    const r = runCanary({ DATA_BACKEND: "files" }, marker);
    expect(r.status, r.output).toBe(0);
    expect(existsSync(marker)).toBe(true);
  }, 60_000);
});
