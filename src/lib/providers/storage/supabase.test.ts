/**
 * `supabaseStockBytesStore` against a scripted Storage API: `fetch` is
 * injected, so nothing leaves the process. Proves the request shapes this
 * store sends and how it reads Storage's answers. It does not prove Storage
 * answers that way; the bucket does not exist yet, and the queen's first
 * live fetch after creating it is that proof.
 */

import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { SERVER_ONLY_MESSAGE } from "../db/guard";
import { StorageError } from "./errors";
import type { StorageLogRecord } from "./log";
import { fakeStockBytesStore } from "./memory";
import { readStockMetadata } from "./reencode";
import { STOCK_OBJECT_CACHE_CONTROL, supabaseStockBytesStore } from "./supabase";
import type { StockBytesPut } from "./types";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const KEY = "sb_secret_test_only_0123456789";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: KEY };
const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const NAME = "Private Photographer Name";
const SLOW = 60_000;

const FILES = ["640.avif", "640.webp", "1280.avif", "1280.webp", "1920.avif", "1920.webp", "source.jpg"];
const TYPES = ["image/avif", "image/webp", "image/avif", "image/webp", "image/avif", "image/webp", "image/jpeg"];

interface Sent {
  method: string;
  url: string;
  headers: Headers;
  body: Uint8Array | null;
}

let cachedPhoto: Buffer | null = null;
async function photo(): Promise<Buffer> {
  cachedPhoto ??= await sharp({ create: { width: 1920, height: 1200, channels: 3, background: { r: 40, g: 90, b: 120 } } })
    .composite([{ input: await sharp({ create: { width: 500, height: 300, channels: 3, background: { r: 220, g: 200, b: 60 } } }).png().toBuffer(), left: 60, top: 60 }])
    .jpeg({ quality: 88 })
    .toBuffer();
  return cachedPhoto;
}

async function args(overrides: Partial<StockBytesPut> = {}): Promise<StockBytesPut> {
  return {
    storagePath: `stock-photos/${ID}/source.jpg`,
    bytes: await photo(),
    contentType: "image/jpeg",
    credit: { photographerName: NAME, pageUrl: "https://www.pexels.com/photo/storm-2014422/" },
    ...overrides,
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const uploaded = (url: string) => json({ Key: new URL(url).pathname.replace("/storage/v1/object/", ""), Id: "x" });

function harness(handler: (req: Sent, index: number) => Response | Promise<Response>, options: { maxAttempts?: number; timeoutMs?: number } = {}) {
  const sent: Sent[] = [];
  const logs: StorageLogRecord[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body instanceof Uint8Array ? new Uint8Array(init.body) : null;
    const req: Sent = { method: (init?.method ?? "GET").toUpperCase(), url: String(input), headers: new Headers(init?.headers), body };
    sent.push(req);
    expect(init?.redirect).toBe("error");
    return handler(req, sent.length - 1);
  }) as typeof fetch;
  const store = supabaseStockBytesStore({
    env: ENV,
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
    ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
  return { store, sent, logs, sleeps };
}

async function refusal(run: () => Promise<unknown>, kind: StorageError["kind"]): Promise<StorageError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).kind).toBe(kind);
  return error as StorageError;
}

/** Nothing secret, personal or addressable in an error or a log line. */
function expectClean(text: string) {
  for (const secret of [KEY, NAME, ID, BASE, "pexels.com"]) expect(text).not.toContain(secret);
}

describe("configuration and the server-only guard", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)["window"];
  });

  it("refuses with not_configured before any request when the env is missing, anon, or exposed", () => {
    for (const env of [
      {},
      { SUPABASE_URL: BASE },
      { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_abc" },
      // Assembled from parts so db/separation.test.ts's name scan stays exact.
      { ...ENV, ["NEXT" + "_PUBLIC_SUPABASE_SERVICE_ROLE_KEY"]: KEY },
      { SUPABASE_URL: `${BASE}/rest/v1`, SUPABASE_SERVICE_ROLE_KEY: KEY },
    ]) {
      let error: unknown = null;
      try {
        supabaseStockBytesStore({ env, fetchImpl: (() => Promise.reject(new Error("no request expected"))) as typeof fetch });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(StorageError);
      expect((error as StorageError).kind).toBe("not_configured");
      expect((error as Error).message).not.toContain(KEY);
    }
  });

  it("throws in a browser-like runtime before reading the key", () => {
    (globalThis as Record<string, unknown>)["window"] = {};
    expect(() => supabaseStockBytesStore({ env: ENV })).toThrow(SERVER_ONLY_MESSAGE);
  });
});

describe("upload shapes", () => {
  it(
    "posts the six variants then the master, each to stock-photos/<id>/<file>, never overwriting, with exactly the fake's bytes",
    async () => {
      const { store, sent, logs } = harness((req) => uploaded(req.url));
      await store.put(await args());

      expect(sent.map((r) => r.method)).toEqual(Array(7).fill("POST"));
      expect(sent.map((r) => r.url)).toEqual(FILES.map((f) => `${BASE}/storage/v1/object/stock-photos/${ID}/${f}`));
      sent.forEach((req, i) => {
        expect(req.headers.get("apikey")).toBe(KEY);
        expect(req.headers.get("authorization")).toBe(`Bearer ${KEY}`);
        expect(req.headers.get("content-type")).toBe(TYPES[i]);
        expect(req.headers.get("x-upsert")).toBe("false");
        expect(req.headers.get("cache-control")).toBe(STOCK_OBJECT_CACHE_CONTROL);
      });

      // Parity: the live store stores exactly what the fake stores.
      const fake = fakeStockBytesStore();
      await fake.put(await args());
      sent.forEach((req, i) => {
        const expected = fake.get(`stock-photos/${ID}/${FILES[i]}`);
        expect(Buffer.from(req.body ?? []).equals(Buffer.from(expected ?? [])), FILES[i]).toBe(true);
      });
      // And every body carries the S8 credit.
      for (const req of sent) expect((await readStockMetadata(req.body!)).photographerName).toBe(NAME);

      expect(logs.at(-1)).toMatchObject({ event: "storage.ok", op: "put", renditions: 7 });
      expectClean(JSON.stringify(logs));
    },
    SLOW,
  );

  it("refuses a page off pexels.com before encoding or sending anything", async () => {
    const { store, sent } = harness(() => json({}));
    await refusal(async () => store.put(await args({ credit: { photographerName: NAME, pageUrl: "https://stock.fake.invalid/photos/1" } })), "invalid_request");
    expect(sent).toEqual([]);
  });

  it(
    "retries 503 and 429 with jitter, honoring a short Retry-After, and never reads a retried body",
    async () => {
      let calls = 0;
      const { store, sent, logs, sleeps } = harness((req) => {
        calls += 1;
        if (calls === 1) return new Response("upstream down", { status: 503 });
        if (calls === 2) return new Response("slow down", { status: 429, headers: { "retry-after": "1" } });
        return uploaded(req.url);
      });
      await store.put(await args());
      expect(sent.length).toBe(9);
      expect(sleeps).toEqual([125, 1000]);
      expect(logs.filter((l) => l.event === "storage.retry").map((l) => [l.rendition, l.status])).toEqual([
        ["640.avif", 503],
        ["640.avif", 429],
      ]);
      expectClean(JSON.stringify(logs));
    },
    SLOW,
  );

  it(
    "already there with identical bytes (a retried first attempt that landed) is settled by a read-back and passes",
    async () => {
      const bodies = new Map<string, Uint8Array>();
      const { store, sent } = harness((req) => {
        if (req.method === "GET") return new Response(Buffer.from(bodies.get(req.url)!), { status: 200 });
        bodies.set(req.url, req.body!);
        // Storage's error handler: HTTP 400, the real status in the body.
        return json({ statusCode: "409", code: "ResourceAlreadyExists", error: "Duplicate", message: `The resource already exists ${ID}` }, 400);
      });
      await store.put(await args());
      expect(sent.map((r) => r.method)).toEqual(FILES.flatMap(() => ["POST", "GET"]));
      expect(sent.filter((r) => r.method === "GET").every((r) => r.headers.get("authorization") === `Bearer ${KEY}`)).toBe(true);
    },
    SLOW,
  );

  it(
    "already there with different bytes is conflict, and nothing after it is sent",
    async () => {
      const { store, sent, logs } = harness((req) =>
        req.method === "GET" ? new Response(Buffer.from("other bytes"), { status: 200 }) : json({ statusCode: "409", error: "Duplicate", message: "The resource already exists" }, 400),
      );
      const error = await refusal(async () => store.put(await args()), "conflict");
      expect(error.message).toContain("640.avif");
      expect(sent.length).toBe(2);
      expect(logs.at(-1)).toMatchObject({ event: "storage.refused", op: "put", errorKind: "conflict" });
      expectClean(error.message + JSON.stringify(logs));
    },
    SLOW,
  );

  it(
    "a missing bucket is not_found naming the bucket to create, after one request",
    async () => {
      const { store, sent } = harness(() => json({ statusCode: "404", code: "NoSuchBucket", error: "Bucket not found", message: "Bucket not found" }, 400));
      const error = await refusal(async () => store.put(await args()), "not_found");
      expect(error.message).toContain("stock-photos bucket does not exist");
      expect(error.status).toBe(404);
      expect(sent.length).toBe(1);
      // An older Storage build's shape, error text only, reads the same.
      const older = harness(() => json({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }, 400));
      expect((await refusal(async () => older.store.put(await args()), "not_found")).message).toContain("does not exist");
    },
    SLOW,
  );

  it(
    "maps 403, 413 and 415, carrying nothing from the body",
    async () => {
      for (const [status, kind] of [
        ["403", "unauthorized"],
        ["413", "too_large"],
        ["415", "invalid_request"],
      ] as const) {
        const { store } = harness(() => json({ statusCode: status, error: "x", message: `echo ${KEY} ${NAME} stock-photos/${ID}` }, 400));
        const error = await refusal(async () => store.put(await args()), kind);
        expectClean(error.message);
      }
    },
    SLOW,
  );

  it(
    "gives up after maxAttempts: 5xx is upstream, a hung request is timeout",
    async () => {
      const down = harness(() => new Response("", { status: 502 }), { maxAttempts: 2 });
      await refusal(async () => down.store.put(await args()), "upstream");
      expect(down.sent.length).toBe(2);

      const hung = harness(
        // Ignores the signal and fails late, as a hung socket would; the store's own deadline decides.
        () => new Promise<Response>((_, reject) => setTimeout(() => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })), 30)),
        { maxAttempts: 2, timeoutMs: 10 },
      );
      await refusal(async () => hung.store.put(await args()), "timeout");
      expect(hung.sent.length).toBe(2);
      expect(hung.logs.map((l) => l.errorKind).filter(Boolean)).toContain("timeout");
    },
    SLOW,
  );

  it(
    "a 200 naming a different object key is malformed_response",
    async () => {
      const { store } = harness(() => json({ Key: "owner-photos/elsewhere.jpg" }));
      await refusal(async () => store.put(await args()), "malformed_response");
    },
    SLOW,
  );
});

describe("read: one variant for the /_media route", () => {
  const VARIANT = `stock-photos/${ID}/1280.webp`;

  it("GETs exactly stock-photos/<id>/<W>.<fmt> with the service-role headers, types it from the path, and never follows a redirect", async () => {
    const body = Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 stored bytes");
    const { store, sent, logs } = harness(() => new Response(body, { status: 200, headers: { "content-type": "text/html", "content-length": String(body.length) } }));
    const got = await store.read(VARIANT);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "GET", url: `${BASE}/storage/v1/object/stock-photos/${ID}/1280.webp` });
    expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(sent[0]!.headers.get("apikey")).toBe(KEY);
    // Storage said text/html; the path says image/webp, and the path decides.
    expect(got?.contentType).toBe("image/webp");
    expect(Buffer.from(got!.bytes).equals(body)).toBe(true);
    expect(logs.at(-1)).toMatchObject({ event: "storage.ok", op: "read", rendition: "1280.webp", bytes: body.length });
    expectClean(JSON.stringify(logs));
  });

  it("a missing object or bucket is null, after one request, with nothing from the body anywhere", async () => {
    for (const answer of [
      json({ statusCode: "404", error: "not_found", message: `Object not found stock-photos/${ID}/1280.webp` }, 400),
      json({ statusCode: "404", code: "NoSuchBucket", error: "Bucket not found", message: "Bucket not found" }, 400),
      new Response("", { status: 404 }),
    ]) {
      const { store, sent, logs } = harness(() => answer.clone());
      expect(await store.read(VARIANT)).toBeNull();
      expect(sent).toHaveLength(1);
      expect(logs.at(-1)).toMatchObject({ event: "storage.refused", op: "read", errorKind: "not_found" });
      expectClean(JSON.stringify(logs));
    }
  });

  it("refuses the master, another bucket and a malformed path before any request", async () => {
    const { store, sent } = harness(() => json({}));
    for (const path of [`stock-photos/${ID}/source.jpg`, `owner-photos/${ID}/1280.webp`, `stock-photos/${ID}/1280.png`, `stock-photos/${ID}/../x/1280.webp`, ""]) {
      await refusal(() => store.read(path), "invalid_request");
    }
    expect(sent).toEqual([]);
  });

  it("maps 403 and exhausted 5xx the way an upload does, and refuses an oversized object by its header without reading it", async () => {
    const denied = harness(() => json({ statusCode: "403", error: "x", message: `echo ${KEY}` }, 400));
    expectClean((await refusal(() => denied.store.read(VARIANT), "unauthorized")).message);

    const down = harness(() => new Response("", { status: 503 }), { maxAttempts: 2 });
    await refusal(() => down.store.read(VARIANT), "upstream");
    expect(down.sent).toHaveLength(2);

    let read = false;
    const huge = harness(
      () =>
        new Response(
          new ReadableStream(
            {
              pull() {
                read = true;
              },
            },
            // No eager pull: only a reader asking for bytes would set the flag.
            { highWaterMark: 0 },
          ),
          { status: 200, headers: { "content-length": String(26 * 1024 * 1024) } },
        ),
    );
    await refusal(() => huge.store.read(VARIANT), "too_large");
    expect(read).toBe(false);
  });

  it(
    "the fake reads back exactly what its put stored, typed from the path, and null for a variant never stored",
    async () => {
      const fake = fakeStockBytesStore();
      await fake.put(await args());
      for (const [file, type] of [["640.avif", "image/avif"], ["1920.webp", "image/webp"]] as const) {
        const got = await fake.read(`stock-photos/${ID}/${file}`);
        expect(got?.contentType).toBe(type);
        expect(Buffer.from(got!.bytes).equals(Buffer.from(fake.get(`stock-photos/${ID}/${file}`)!))).toBe(true);
        expect((await readStockMetadata(got!.bytes)).photographerName).toBe(NAME);
      }
      expect(await fake.read(`stock-photos/0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d/1280.webp`)).toBeNull();
      await refusal(() => fake.read(`stock-photos/${ID}/source.jpg`), "invalid_request");
    },
    SLOW,
  );
});
