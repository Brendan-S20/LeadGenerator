/**
 * The server-only guard and the environment rules for the service-role key.
 * ADR-0005, ADR-0017 (security amendment).
 *
 * SUPABASE_SERVICE_ROLE_KEY bypasses every RLS policy in the database. It
 * gates the whole money loop and the suppression list, and after ADR-0017 it
 * backs every server-side store on browser-originated requests, with tenant
 * isolation resting on this adapter's required tenant keys rather than on
 * RLS. If it reaches a client bundle, anyone can read and write every table.
 *
 * Why an explicit check and not `import "server-only"`: that package throws
 * whenever it is resolved without the `react-server` export condition, which
 * is true of vitest and of `tsx` scripts (the suppression backfill imports
 * this adapter). So the guard is a runtime check, evaluated when `client.ts`
 * is first imported, and `separation.test.ts` adds the static half: no
 * `"use client"` module and no middleware reaches this directory through any
 * chain of runtime imports.
 */

import { assertDbConfigSafeUnderTest } from "@/lib/env/prod-guard";
import { DbError } from "./errors";

export const SERVER_ONLY_MESSAGE =
  "src/lib/providers/db is server only (ADR-0017, ADR-0005): it holds SUPABASE_SERVICE_ROLE_KEY, " +
  "which bypasses row level security, and it must never be bundled for or evaluated in a browser. " +
  "Import it from a Server Component, a route handler, a server action or a script, never from a " +
  '"use client" module or middleware.';

/**
 * Throws in a browser or browser-like context: a `window` or `document`
 * global, or a web worker's `importScripts`. Node, the Next.js server and the
 * Edge runtime have none of the three.
 */
export function assertServerRuntime(scope: object = globalThis): void {
  const g = scope as Record<string, unknown>;
  const browserLike =
    typeof g["window"] !== "undefined" || typeof g["document"] !== "undefined" || typeof g["importScripts"] === "function";
  if (browserLike) throw new Error(SERVER_ONLY_MESSAGE);
}

export const URL_ENV = "SUPABASE_URL";
export const KEY_ENV = "SUPABASE_SERVICE_ROLE_KEY";

/** Env shape this module reads. Injected in tests; `process.env` otherwise. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

export interface DbConfig {
  readonly url: string;
  readonly serviceRoleKey: string;
}

const CONFIG_OP = "configure";

/**
 * Reads and validates SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Every
 * refusal is `DbError` kind `not_configured` with a message that names env
 * variables and never quotes a value.
 */
export function readDbConfig(env: EnvSource): DbConfig {
  assertNoPublicServiceKey(env);

  const rawUrl = env[URL_ENV]?.trim();
  if (!rawUrl) {
    const hint = env["NEXT_PUBLIC_SUPABASE_URL"]
      ? " NEXT_PUBLIC_SUPABASE_URL is set but is not read here: the server client uses the server-only name."
      : "";
    throw new DbError("not_configured", CONFIG_OP, {}, `${URL_ENV} is not set.${hint}`);
  }
  const url = validateUrl(rawUrl);

  const key = env[KEY_ENV]?.trim();
  if (!key) throw new DbError("not_configured", CONFIG_OP, {}, `${KEY_ENV} is not set.`);
  assertServiceRoleKey(key);

  // #96, #223: under vitest, refuse the live project whatever config started
  // the run. Throws ProductionTestEnvError, naming variables only.
  assertDbConfigSafeUnderTest(url, key);

  return { url, serviceRoleKey: key };
}

/**
 * The service-role key must never sit under a NEXT_PUBLIC_ name, because
 * Next.js inlines every NEXT_PUBLIC_ variable into client bundles at build
 * time. Two checks: a NEXT_PUBLIC_ name that says what it is, and any
 * NEXT_PUBLIC_ value equal to the service-role key (the key pasted into the
 * anon slot). Refuses to construct a client in either case.
 */
export function assertNoPublicServiceKey(env: EnvSource): void {
  const key = env[KEY_ENV]?.trim();
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("NEXT_PUBLIC_")) continue;
    const named = /SERVICE_ROLE|SUPABASE_SECRET|SUPABASE_.*SECRET/.test(name);
    const same = Boolean(key) && typeof value === "string" && value.trim() === key;
    if (named || same) {
      throw new DbError(
        "not_configured",
        CONFIG_OP,
        {},
        `the Supabase service-role key is exposed under a NEXT_PUBLIC_ variable (${name}), which Next.js ` +
          `inlines into browser bundles. Remove it and rotate the key in the Supabase dashboard.`,
      );
    }
  }
}

function validateUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new DbError("not_configured", CONFIG_OP, {}, `${URL_ENV} is not a URL.`);
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) {
    throw new DbError("not_configured", CONFIG_OP, {}, `${URL_ENV} must be https (http only for localhost).`);
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new DbError(
      "not_configured",
      CONFIG_OP,
      {},
      `${URL_ENV} must be the project base URL (https://<ref>.supabase.co), not a /rest/v1 or other path.`,
    );
  }
  return parsed.origin;
}

/**
 * Accepts a new-style secret key (`sb_secret_...`) or a legacy JWT whose
 * `role` claim is `service_role`. Refuses a publishable or anon key. That
 * refusal matters more than it looks: with an anon key, RLS answers most
 * reads here with zero rows and no error, so a tenant lookup would read as
 * "no such tenant" rather than failing loudly.
 */
export function assertServiceRoleKey(key: string): void {
  if (key.startsWith("sb_secret_")) return;
  if (key.startsWith("sb_publishable_")) {
    throw new DbError("not_configured", CONFIG_OP, {}, `${KEY_ENV} holds a publishable key, not the secret (service-role) key.`);
  }
  const role = jwtRole(key);
  if (role === "service_role") return;
  if (role === "anon" || role === "authenticated") {
    throw new DbError("not_configured", CONFIG_OP, {}, `${KEY_ENV} holds the ${role} key, not the service-role key.`);
  }
  throw new DbError(
    "not_configured",
    CONFIG_OP,
    {},
    `${KEY_ENV} is not a recognizable service-role key (expected sb_secret_... or a service_role JWT).`,
  );
}

function jwtRole(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    if (payload && typeof payload === "object" && "role" in payload) {
      const role = (payload as { role: unknown }).role;
      return typeof role === "string" ? role : null;
    }
    return null;
  } catch {
    return null;
  }
}
