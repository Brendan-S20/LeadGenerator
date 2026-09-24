import { describe, expect, it, vi } from "vitest";
import { createDbClient, isRepeatSafe, resilientFetch, tableOf } from "./client";
import { FETCH_TIMEOUT_NAME, FETCH_TRANSPORT_NAME } from "./errors";
import type { DbLogRecord } from "./log";

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const ADDRESS = "opted.out@example.com";

type Call = { url: string; method: string; headers: Headers };

function recordingFetch(respond: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call = { url, method: (init?.method ?? "GET").toUpperCase(), headers: new Headers(init?.headers) };
    calls.push(call);
    return respond(call, calls.length);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("createDbClient", () => {
  it("constructs without dialing out", async () => {
    const { impl, calls } = recordingFetch(() => json([]));
    createDbClient({ env: ENV, fetchImpl: impl });
    // Let any deferred auth or realtime initialization run.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(calls).toHaveLength(0);
  });

  it("sends a query through the injected fetch with the service-role key and no caching", async () => {
    let seenInit: RequestInit | undefined;
    const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenInit = init;
      expect(String(input)).toBe(`${ENV.SUPABASE_URL}/rest/v1/tenants?select=id&slug=eq.acme-roofing`);
      return json([{ id: "t1" }]);
    }) as typeof fetch;
    const client = createDbClient({ env: ENV, fetchImpl: impl });
    const { data, error } = await client.from("tenants").select("id").eq("slug", "acme-roofing");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: "t1" }]);
    const headers = new Headers(seenInit?.headers);
    expect(headers.get("apikey")).toBe(ENV.SUPABASE_SERVICE_ROLE_KEY);
    expect(seenInit?.cache).toBe("no-store");
    expect(seenInit?.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses to construct from an unsafe env before building anything", () => {
    const { impl, calls } = recordingFetch(() => json([]));
    expect(() => createDbClient({ env: { ...ENV, NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "x" }, fetchImpl: impl })).toThrow(/NEXT_PUBLIC_/);
    expect(() => createDbClient({ env: {}, fetchImpl: impl })).toThrow(/SUPABASE_URL is not set/);
    expect(calls).toHaveLength(0);
  });
});

describe("isRepeatSafe", () => {
  it("repeats reads, updates and deletes, and a POST only when it is an on-conflict insert", () => {
    for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE"]) expect(isRepeatSafe(method, "")).toBe(true);
    expect(isRepeatSafe("POST", "return=representation")).toBe(false);
    expect(isRepeatSafe("POST", "resolution=ignore-duplicates,return=representation")).toBe(true);
    expect(isRepeatSafe("POST", "resolution=merge-duplicates")).toBe(true);
  });
});

describe("tableOf", () => {
  it("never returns the query string, which carries filter values", () => {
    expect(tableOf(`${ENV.SUPABASE_URL}/rest/v1/outbound_suppressions?normalized_email=eq.${ADDRESS}`)).toBe("outbound_suppressions");
    expect(tableOf("garbage")).toBe("unknown");
  });
});

describe("resilientFetch", () => {
  const url = `${ENV.SUPABASE_URL}/rest/v1/outbound_suppressions?normalized_email=eq.${encodeURIComponent(ADDRESS)}`;

  function setup(respond: (call: Call, n: number) => Response | Promise<Response>, extra: { maxAttempts?: number; timeoutMs?: number } = {}) {
    const { impl, calls } = recordingFetch(respond);
    const logs: DbLogRecord[] = [];
    const sleeps: number[] = [];
    const wrapped = resilientFetch({
      fetchImpl: impl,
      logger: (r) => logs.push(r),
      sleep: async (ms) => void sleeps.push(ms),
      random: () => 0.5,
      ...extra,
    });
    return { wrapped, calls, logs, sleeps };
  }

  it("retries a 503 on a read with jittered backoff, then succeeds", async () => {
    const { wrapped, calls, logs, sleeps } = setup((_, n) => (n < 3 ? json({ message: ADDRESS }, 503) : json([])));
    const res = await wrapped(url, { method: "GET" });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
    expect(logs.map((l) => l.event)).toEqual(["db.retry", "db.retry"]);
  });

  it("honors Retry-After on a 429, capped", async () => {
    const { wrapped, sleeps } = setup((_, n) => (n === 1 ? json({}, 429, { "retry-after": "60" }) : json([])));
    await wrapped(url, { method: "GET" });
    expect(sleeps).toEqual([2000]);
  });

  it("returns the last 5xx after max attempts rather than looping", async () => {
    const { wrapped, calls } = setup(() => json({}, 500), { maxAttempts: 3 });
    expect((await wrapped(url, { method: "GET" })).status).toBe(500);
    expect(calls).toHaveLength(3);
  });

  it("never repeats a plain POST, whose first attempt may have landed", async () => {
    const { wrapped, calls } = setup(() => json({}, 503));
    const res = await wrapped(url, { method: "POST", headers: { Prefer: "return=representation" } });
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(1);
  });

  it("does repeat an ignore-duplicates insert", async () => {
    const { wrapped, calls } = setup((_, n) => (n === 1 ? json({}, 502) : json([])));
    await wrapped(url, { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" } });
    expect(calls).toHaveLength(2);
  });

  it("turns a hung request into a named timeout after its attempts", async () => {
    let attempts = 0;
    const logs: DbLogRecord[] = [];
    // Hangs until its signal aborts, the way a real fetch honors the deadline.
    const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        attempts += 1;
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as typeof fetch;
    const wrapped = resilientFetch({ fetchImpl: hangingFetch, timeoutMs: 15, maxAttempts: 2, logger: (r) => logs.push(r), sleep: async () => undefined });
    const error = await wrapped(url, { method: "GET" }).then(() => null, (e: unknown) => e as Error);
    expect(error?.name).toBe(FETCH_TIMEOUT_NAME);
    expect(attempts).toBe(2);
    expect(logs.map((l) => [l.event, l.errorKind])).toEqual([
      ["db.retry", "timeout"],
      ["db.error", "timeout"],
    ]);
  });

  it("names a dead socket as transport, and does not retry a caller's own abort", async () => {
    const { wrapped } = setup(() => {
      throw new TypeError("fetch failed");
    }, { maxAttempts: 2 });
    const error = await wrapped(url).then(() => null, (e: unknown) => e as Error);
    expect(error?.name).toBe(FETCH_TRANSPORT_NAME);

    const controller = new AbortController();
    controller.abort();
    const aborted = setup(() => {
      throw new DOMException("aborted", "AbortError");
    });
    await expect(aborted.wrapped(url, { signal: controller.signal })).rejects.toThrow("aborted");
    expect(aborted.calls).toHaveLength(1);
  });

  it("logs no URL, no query string and no address", async () => {
    const { wrapped, logs } = setup((_, n) => (n === 1 ? json({ details: ADDRESS }, 503) : json([])));
    await wrapped(url, { method: "GET" });
    const serialized = JSON.stringify(logs);
    expect(serialized).not.toContain("example.com");
    expect(serialized).not.toContain("supabase.co");
    expect(logs[0]).toMatchObject({ op: "outbound_suppressions", method: "GET", status: 503 });
  });
});
