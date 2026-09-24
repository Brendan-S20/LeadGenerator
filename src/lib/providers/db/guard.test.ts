import { afterEach, describe, expect, it, vi } from "vitest";
import { DbError } from "./errors";
import { SERVER_ONLY_MESSAGE, assertNoPublicServiceKey, assertServerRuntime, assertServiceRoleKey, readDbConfig } from "./guard";

/** A syntactically valid, unsigned test JWT. Never a real key. */
function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.c2lnbmF0dXJl`;
}

const URL_OK = "https://abcdefghijklmnopqrst.supabase.co";
const SECRET = "sb_secret_test_only_0123456789";

function configError(fn: () => unknown): DbError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).kind).toBe("not_configured");
    return error as DbError;
  }
  throw new Error("expected a not_configured DbError");
}

describe("server-only guard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("passes in Node and throws for window, document or a worker scope", () => {
    expect(() => assertServerRuntime()).not.toThrow();
    expect(() => assertServerRuntime({ window: {} })).toThrow(SERVER_ONLY_MESSAGE);
    expect(() => assertServerRuntime({ document: {} })).toThrow(SERVER_ONLY_MESSAGE);
    expect(() => assertServerRuntime({ importScripts: () => undefined })).toThrow(SERVER_ONLY_MESSAGE);
  });

  it("the message names ADR-0017 and says where to import from", () => {
    expect(SERVER_ONLY_MESSAGE).toContain("ADR-0017");
    expect(SERVER_ONLY_MESSAGE).toContain('"use client"');
  });

  it("importing the client module in a browser context throws before anything else runs", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    await expect(import("./client")).rejects.toThrow(SERVER_ONLY_MESSAGE);
  });

  it("importing the package entry in a browser context throws too", async () => {
    vi.stubGlobal("document", {});
    vi.resetModules();
    await expect(import("./index")).rejects.toThrow(SERVER_ONLY_MESSAGE);
  });

  it("the types module stays importable anywhere: it has no runtime guard to trip", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    await expect(import("./types")).resolves.toBeDefined();
  });
});

describe("readDbConfig", () => {
  it("accepts a base URL and a secret key, and trims both", () => {
    expect(readDbConfig({ SUPABASE_URL: ` ${URL_OK}/ `, SUPABASE_SERVICE_ROLE_KEY: ` ${SECRET} ` })).toEqual({
      url: URL_OK,
      serviceRoleKey: SECRET,
    });
  });

  it("accepts a legacy service_role JWT and http only for localhost", () => {
    const key = jwt({ role: "service_role", iss: "supabase" });
    expect(readDbConfig({ SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: key }).url).toBe("http://127.0.0.1:54321");
    configError(() => readDbConfig({ SUPABASE_URL: "http://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: key }));
  });

  it("refuses a missing URL and points at the NEXT_PUBLIC_ name that is not read", () => {
    const error = configError(() =>
      readDbConfig({ NEXT_PUBLIC_SUPABASE_URL: URL_OK, SUPABASE_SERVICE_ROLE_KEY: SECRET }),
    );
    expect(error.message).toContain("SUPABASE_URL is not set");
    expect(error.message).toContain("NEXT_PUBLIC_SUPABASE_URL is set but is not read here");
    expect(error.message).not.toContain(URL_OK);
  });

  it("refuses a missing key, a REST path, and a non-URL", () => {
    configError(() => readDbConfig({ SUPABASE_URL: URL_OK }));
    configError(() => readDbConfig({ SUPABASE_URL: `${URL_OK}/rest/v1`, SUPABASE_SERVICE_ROLE_KEY: SECRET }));
    configError(() => readDbConfig({ SUPABASE_URL: "not a url", SUPABASE_SERVICE_ROLE_KEY: SECRET }));
  });
});

describe("assertServiceRoleKey", () => {
  it("refuses publishable, anon and authenticated keys, which RLS would answer with silent empty reads", () => {
    for (const key of ["sb_publishable_abc", jwt({ role: "anon" }), jwt({ role: "authenticated" }), "garbage", jwt({ sub: "x" })]) {
      const error = configError(() => assertServiceRoleKey(key));
      expect(error.message).not.toContain(key);
    }
  });

  it("accepts sb_secret_ and service_role JWTs", () => {
    expect(() => assertServiceRoleKey(SECRET)).not.toThrow();
    expect(() => assertServiceRoleKey(jwt({ role: "service_role" }))).not.toThrow();
  });
});

describe("the service-role key is never a NEXT_PUBLIC_ variable", () => {
  it("refuses a NEXT_PUBLIC_ name that says service role or secret", () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SERVICE_ROLE", "NEXT_PUBLIC_SUPABASE_SECRET_KEY"]) {
      const error = configError(() => assertNoPublicServiceKey({ [name]: "anything", SUPABASE_SERVICE_ROLE_KEY: SECRET }));
      expect(error.message).toContain(name);
      expect(error.message).not.toContain(SECRET);
    }
  });

  it("refuses the key's value pasted under any NEXT_PUBLIC_ name, without quoting it", () => {
    const error = configError(() =>
      readDbConfig({ SUPABASE_URL: URL_OK, SUPABASE_SERVICE_ROLE_KEY: SECRET, NEXT_PUBLIC_SUPABASE_ANON_KEY: SECRET }),
    );
    expect(error.message).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    expect(error.message).not.toContain(SECRET);
  });

  it("leaves harmless NEXT_PUBLIC_ variables alone", () => {
    expect(() =>
      assertNoPublicServiceKey({ NEXT_PUBLIC_SUPABASE_URL: URL_OK, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x", SUPABASE_SERVICE_ROLE_KEY: SECRET }),
    ).not.toThrow();
  });
});
