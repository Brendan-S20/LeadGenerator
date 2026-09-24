import { afterEach, describe, expect, it, vi } from "vitest";
import { setProviders, type Providers } from "@/lib/providers";
import { fakeDb } from "@/lib/providers/db";
import { DataBackendConfigError, selectDataBackend, setStoreDbForTests, storeDb } from "./data-backend";

/**
 * ADR-0017 decisions 2 and 3: one DATA_BACKEND for every store, files by
 * default off Vercel, and the files backend refusing to load on Vercel.
 */

describe("selectDataBackend", () => {
  it("defaults to files, and accepts files and postgres", () => {
    expect(selectDataBackend({})).toBe("files");
    expect(selectDataBackend({ DATA_BACKEND: "" })).toBe("files");
    expect(selectDataBackend({ DATA_BACKEND: "files" })).toBe("files");
    expect(selectDataBackend({ DATA_BACKEND: "postgres" })).toBe("postgres");
    expect(selectDataBackend({ DATA_BACKEND: " postgres " })).toBe("postgres");
  });

  it("refuses anything else rather than guessing", () => {
    for (const value of ["supabase", "Postgres", "pg", "file"]) {
      expect(() => selectDataBackend({ DATA_BACKEND: value })).toThrow(DataBackendConfigError);
    }
  });

  it("refuses the files backend on Vercel, set or unset, and allows postgres there", () => {
    expect(() => selectDataBackend({ VERCEL: "1" })).toThrow(/Vercel/);
    expect(() => selectDataBackend({ VERCEL: "1", DATA_BACKEND: "files" })).toThrow(/not-suppressed for everyone/);
    expect(selectDataBackend({ VERCEL: "1", DATA_BACKEND: "postgres" })).toBe("postgres");
  });
});

describe("every store module refuses at load on Vercel with the files backend", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const modules = [
    "@/app/_lib/sites/store",
    "@/app/_lib/accounts/store",
    "@/app/_lib/accounts/session",
    "@/app/_lib/billing/store",
    "@/app/_lib/suppression/store",
    "@/app/api/interest/store",
  ];

  for (const name of modules) {
    it(`${name} throws at import`, async () => {
      vi.resetModules();
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("DATA_BACKEND", "");
      await expect(import(name)).rejects.toThrow(/Vercel/);
    });

    it(`${name} loads on Vercel with DATA_BACKEND=postgres, needing no key until first use`, async () => {
      vi.resetModules();
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("DATA_BACKEND", "postgres");
      vi.stubEnv("SUPABASE_URL", "");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
      await expect(import(name)).resolves.toBeDefined();
    });
  }
});

describe("storeDb resolution", () => {
  afterEach(() => {
    setStoreDbForTests(null);
    vi.unstubAllEnvs();
  });

  it("prefers a test-installed Db, then the composition root's providers().db", () => {
    const registered = fakeDb();
    setProviders({ db: registered } as unknown as Providers);
    expect(storeDb()).toBe(registered);
    const installed = fakeDb();
    setStoreDbForTests(installed);
    expect(storeDb()).toBe(installed);
  });

  it("falls back to the shared adapter, which refuses loudly without its keys", () => {
    setProviders({} as unknown as Providers);
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => storeDb()).toThrow(/not_configured|SUPABASE_URL/);
  });
});
