/**
 * The supabase-js client, constructed in exactly one place. ADR-0005,
 * ADR-0017.
 *
 * `client.ts` and `postgres.ts` are the only two files in the repository that
 * import `@supabase/*`; `separation.test.ts` fails if a third appears,
 * anywhere. The client is built with the service-role key from the
 * environment and nothing from this file is exported past `postgres.ts`
 * except the factory: no `SupabaseClient` type reaches `types.ts`,
 * `index.ts` or any caller.
 *
 * Every request goes through `resilientFetch`, which owns three things
 * supabase-js does not do the way we need:
 *   1. An explicit per-request deadline (supabase-js has none by default).
 *   2. Retry with full jitter on 429, 5xx, timeouts and transport failures,
 *      but only for requests that are safe to repeat: GET, HEAD, PUT, PATCH
 *      and DELETE, and a POST only when it carries `Prefer: resolution=`
 *      (an on-conflict insert). Every insert this adapter issues is one of
 *      those, with a client-chosen id, so a retried insert whose first
 *      attempt landed is a no-op rather than a duplicate. The one exception
 *      is `opsSigninFailures.insert` (INV-28 clause 5), which carries no
 *      values at all and so has no key to conflict on: it is a plain POST,
 *      sent once, and a failure reaches the caller, which refuses the sign-in.
 *      postgrest-js's own retry (GET only, no jitter) is switched off with
 *      `db.retry: false` so there is one policy, not two stacked.
 *   3. Retry logging that never includes the URL, whose query string carries
 *      filter values such as a suppressed address.
 */

import { createClient } from "@supabase/supabase-js";
import { assertTestRequestSafe } from "@/lib/env/prod-guard";
import { assertServerRuntime, readDbConfig, type DbConfig, type EnvSource } from "./guard";
import { FETCH_TIMEOUT_NAME, FETCH_TRANSPORT_NAME } from "./errors";
import { defaultDbLogger, type DbLogger } from "./log";

// Evaluated on first import. In a browser this throws before the key is read.
assertServerRuntime();

export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 200;
const MAX_BACKOFF_MS = 2_000;

export interface DbClientOptions {
  /** Defaults to `process.env`. */
  env?: EnvSource;
  /** Injected in tests so no request ever leaves the process. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxAttempts?: number;
  logger?: DbLogger;
  /** Injected so the retry schedule is testable without real waiting. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected so jitter is testable. Returns [0, 1). */
  random?: () => number;
}

class FetchFailure extends Error {
  constructor(name: typeof FETCH_TIMEOUT_NAME | typeof FETCH_TRANSPORT_NAME, message: string) {
    super(message);
    this.name = name;
  }
}

function methodOf(input: RequestInfo | URL, init: RequestInit | undefined): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof input === "object" && "method" in input && typeof input.method === "string") return input.method.toUpperCase();
  return "GET";
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** `/rest/v1/<table>` to `<table>`; anything else to its first path segment. Never the query. */
export function tableOf(url: string): string {
  try {
    const path = new URL(url).pathname;
    const rest = /\/rest\/v1\/([a-z0-9_]+)/.exec(path);
    if (rest?.[1]) return rest[1];
    const first = path.split("/").filter(Boolean)[0];
    return first && /^[a-z0-9_-]+$/.test(first) ? first : "unknown";
  } catch {
    return "unknown";
  }
}

function headerValue(init: RequestInit | undefined, name: string): string {
  if (!init?.headers) return "";
  return new Headers(init.headers).get(name) ?? "";
}

/** The repeat-safety rule, stated once. Exported for its test. */
export function isRepeatSafe(method: string, prefer: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "PUT" || method === "PATCH" || method === "DELETE") return true;
  return method === "POST" && /resolution=(ignore|merge)-duplicates/.test(prefer);
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

export function resilientFetch(options: DbClientOptions = {}): typeof fetch {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const log = options.logger ?? defaultDbLogger;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;

  function backoff(attempt: number, retryAfterSeconds: number | null): number {
    if (retryAfterSeconds !== null) return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
    const ceiling = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    return Math.round(random() * ceiling);
  }

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // #96, #223: under vitest, never out through the real fetch to a
    // non-loopback host. Outside the retry loop, so it is never retried.
    assertTestRequestSafe(urlOf(input), options.fetchImpl);
    const method = methodOf(input, init);
    const table = tableOf(urlOf(input));
    const repeatable = isRepeatSafe(method, headerValue(init, "Prefer"));
    const callerSignal = init?.signal ?? undefined;

    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      const deadline = AbortSignal.timeout(timeoutMs);
      const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline;
      const last = !repeatable || attempt >= maxAttempts;

      let response: Response;
      try {
        response = await doFetch(input, { ...init, signal, cache: "no-store" });
      } catch (error) {
        // A caller-side abort is the caller's decision, not a fault to retry.
        if (callerSignal?.aborted) throw error;
        const timedOut = deadline.aborted || isTimeout(error);
        const failure = timedOut
          ? new FetchFailure(FETCH_TIMEOUT_NAME, `request exceeded ${timeoutMs} ms`)
          : new FetchFailure(FETCH_TRANSPORT_NAME, "request did not complete");
        log({
          event: last ? "db.error" : "db.retry",
          op: table,
          method,
          attempt,
          ms: Date.now() - started,
          errorKind: timedOut ? "timeout" : "transport",
        });
        if (last) throw failure;
        await sleep(backoff(attempt, null));
        continue;
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || last) return response;

      const header = response.headers.get("retry-after");
      const retryAfter = header && /^\d+$/.test(header) ? Number(header) : null;
      // The body is not read: an error body can quote row values.
      await response.body?.cancel().catch(() => undefined);
      log({ event: "db.retry", op: table, method, attempt, ms: Date.now() - started, status: response.status });
      await sleep(backoff(attempt, retryAfter));
    }
  };
}

/**
 * Builds the service-role client. Throws `DbError` kind `not_configured`
 * before constructing anything when the env is missing or unsafe. Does not
 * dial out: supabase-js makes no request until a query runs, and auth
 * persistence, token refresh and URL session detection are all off.
 */
export function createDbClient(options: DbClientOptions = {}) {
  assertServerRuntime();
  const config: DbConfig = readDbConfig(options.env ?? process.env);
  return createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { schema: "public", retry: false },
    global: { fetch: resilientFetch(options) },
  });
}

export type DbClient = ReturnType<typeof createDbClient>;
