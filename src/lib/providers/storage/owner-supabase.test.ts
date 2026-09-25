/**
 * `supabaseOwnerBytesStore` against a scripted Storage API: `fetch` is
 * injected, so nothing leaves the process. Proves the request shapes the
 * owner store sends, that it stores exactly the fake's bytes, that every
 * refusal happens before any request, and that no log line or error carries
 * a key, a URL, a tenant id or a media id. It does not prove Storage answers
 * that way: the `owner-photos` bucket does not exist yet.
 */

import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { SERVER_ONLY_MESSAGE } from "../db/guard";
import { StorageError } from "./errors";
import type { StorageLogRecord } from "./log";
import { fakeOwnerBytesStore } from "./owner-memory";
import { OWNER_MAX_INPUT_BYTES } from "./owner-reencode";
import { OWNER_OBJECT_CACHE_CONTROL, supabaseOwnerBytesStore } from "./owner-supabase";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const KEY = "sb_secret_test_only_0123456789";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: KEY };
const TENANT = "0e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b";
const OTHER_TENANT = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
const MEDIA = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const REF = { tenantId: TENANT, mediaId: MEDIA };
const DIR = `${BASE}/storage/v1/object/owner-photos/${TENANT}/${MEDIA}`;
const VARIANTS = ["640.avif", "640.webp", "1280.avif", "1280.webp", "1920.avif", "1920.webp"];
const SLOW = 60_000;

interface Sent {
  method: string;
  url: string;
  headers: Headers;
  body: Uint8Array | null;
  text: string | null;
}

let cachedPhoto: Buffer | null = null;
async function photo(): Promise<Buffer> {
  cachedPhoto ??= await sharp({ create: { width: 2000, height: 1300, channels: 3, background: { r: 40, g: 90, b: 120 } } })
    .composite([{ input: await sharp({ create: { width: 500, height: 300, channels: 3, background: { r: 220, g: 200, b: 60 } } }).png().toBuffer(), left: 60, top: 60 }])
    .withExif({ IFD0: { Artist: "Owner Street 12" } })
    .jpeg({ quality: 88 })
    .toBuffer();
  return cachedPhoto;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const uploaded = (url: string) => json({ Key: new URL(url).pathname.replace("/storage/v1/object/", ""), Id: "x" });

function harness(handler: (req: Sent, index: number) => Response | Promise<Response>, options: { maxAttempts?: number } = {}) {
  const sent: Sent[] = [];
  const logs: StorageLogRecord[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body instanceof Uint8Array ? new Uint8Array(init.body) : null;
    const text = typeof init?.body === "string" ? init.body : null;
    const req: Sent = { method: (init?.method ?? "GET").toUpperCase(), url: String(input), headers: new Headers(init?.headers), body, text };
    sent.push(req);
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return handler(req, sent.length - 1);
  }) as typeof fetch;
  const store = supabaseOwnerBytesStore({
    env: ENV,
    fetchImpl,
    logger: (r) => logs.push(r),
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
    ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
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
  expect((error as StorageError).scope).toBe("owner");
  return error as StorageError;
}

/** Nothing secret, personal or addressable in an error or a log line. */
function expectClean(text: string) {
  for (const secret of [KEY, BASE, TENANT, MEDIA, "Owner Street", "owner-photos/"]) expect(text).not.toContain(secret);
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
    ]) {
      let error: unknown = null;
      try {
        supabaseOwnerBytesStore({ env, fetchImpl: (() => Promise.reject(new Error("no request expected"))) as typeof fetch });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(StorageError);
      expect((error as StorageError).kind).toBe("not_configured");
      expect((error as Error).message).toMatch(/^owner photo storage failed/);
      expect((error as Error).message).not.toContain(KEY);
    }
  });

  it("throws in a browser-like runtime before reading the key", () => {
    (globalThis as Record<string, unknown>)["window"] = {};
    expect(() => supabaseOwnerBytesStore({ env: ENV })).toThrow(SERVER_ONLY_MESSAGE);
  });
});

describe("put", () => {
  it(
    "posts one master to owner-photos/<tenant>/<media>/master.jpg, never overwriting, with exactly the fake's bytes and result",
    async () => {
      const { store, sent, logs } = harness((req) => uploaded(req.url));
      const stored = await store.put({ ...REF, bytes: await photo() });

      expect(sent).toHaveLength(1);
      const [req] = sent;
      expect(req).toMatchObject({ method: "POST", url: `${DIR}/master.jpg` });
      expect(req!.headers.get("apikey")).toBe(KEY);
      expect(req!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
      expect(req!.headers.get("content-type")).toBe("image/jpeg");
      expect(req!.headers.get("x-upsert")).toBe("false");
      expect(req!.headers.get("cache-control")).toBe(OWNER_OBJECT_CACHE_CONTROL);

      // Parity: the live store stores exactly what the fake stores, and says so the same way.
      const fake = fakeOwnerBytesStore();
      expect(await fake.put({ ...REF, bytes: await photo() })).toEqual(stored);
      expect(Buffer.from(req!.body!).equals(Buffer.from(fake.get(stored.storagePath)!))).toBe(true);
      expect((await sharp(req!.body!).metadata()).exif).toBeUndefined();

      expect(logs.at(-1)).toMatchObject({ event: "storage.ok", store: "owner", op: "put", renditions: 1, bytes: stored.byteLength });
      expectClean(JSON.stringify(logs));
    },
    SLOW,
  );

  it("every boundary refusal happens before any request: ids, size, HEIC, a failed decode, the floor", async () => {
    const { store, sent, logs } = harness(() => json({}));
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic\u0000\u0000\u0000\u0000mif1heic", "latin1"), Buffer.alloc(64)]);
    const small = await sharp({ create: { width: 1000, height: 700, channels: 3, background: "#224466" } }).jpeg().toBuffer();
    const cases: [Parameters<typeof store.put>[0], StorageError["kind"]][] = [
      [{ tenantId: "acme-plumbing", mediaId: MEDIA, bytes: await photo() }, "invalid_request"],
      [{ ...REF, bytes: new Uint8Array(OWNER_MAX_INPUT_BYTES + 1) }, "too_large"],
      [{ ...REF, bytes: heic }, "unsupported_image"],
      [{ ...REF, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) }, "undecodable"],
      [{ ...REF, bytes: small }, "below_floor"],
    ];
    for (const [args, kind] of cases) {
      const error = await refusal(() => store.put(args), kind);
      expectClean(error.message);
    }
    expect(sent).toEqual([]);
    expect(logs.map((l) => l.event)).toEqual(Array(cases.length).fill("storage.refused"));
    expectClean(JSON.stringify(logs));
  });

  it(
    "already there with identical bytes is settled by a read-back and passes; different bytes are conflict",
    async () => {
      const bodies = new Map<string, Uint8Array>();
      const same = harness((req) => {
        if (req.method === "GET") return new Response(Buffer.from(bodies.get(req.url)!), { status: 200 });
        bodies.set(req.url, req.body!);
        return json({ statusCode: "409", code: "ResourceAlreadyExists", error: "Duplicate", message: `The resource already exists ${TENANT}` }, 400);
      });
      await same.store.put({ ...REF, bytes: await photo() });
      expect(same.sent.map((r) => [r.method, r.url])).toEqual([
        ["POST", `${DIR}/master.jpg`],
        ["GET", `${DIR}/master.jpg`],
      ]);

      const other = harness((req) =>
        req.method === "GET" ? new Response(Buffer.from("other bytes"), { status: 200 }) : json({ statusCode: "409", error: "Duplicate" }, 400),
      );
      const error = await refusal(async () => other.store.put({ ...REF, bytes: await photo() }), "conflict");
      expect(other.logs.at(-1)).toMatchObject({ event: "storage.refused", store: "owner", op: "put", errorKind: "conflict" });
      expectClean(error.message + JSON.stringify(other.logs));
    },
    SLOW,
  );

  it(
    "a missing bucket is not_found naming owner-photos; 503 then 429 retry with jitter",
    async () => {
      const missing = harness(() => json({ statusCode: "404", code: "NoSuchBucket", error: "Bucket not found" }, 400));
      const error = await refusal(async () => missing.store.put({ ...REF, bytes: await photo() }), "not_found");
      expect(error.message).toContain("The owner-photos bucket does not exist");

      let calls = 0;
      const flaky = harness((req) => {
        calls += 1;
        if (calls === 1) return new Response(`down ${TENANT}`, { status: 503 });
        if (calls === 2) return new Response("slow", { status: 429, headers: { "retry-after": "1" } });
        return uploaded(req.url);
      });
      await flaky.store.put({ ...REF, bytes: await photo() });
      expect(flaky.sent).toHaveLength(3);
      expect(flaky.sleeps).toEqual([125, 1000]);
      expect(flaky.logs.filter((l) => l.event === "storage.retry").map((l) => [l.rendition, l.status])).toEqual([
        ["master", 503],
        ["master", 429],
      ]);
      expectClean(JSON.stringify(flaky.logs));
    },
    SLOW,
  );
});

describe("writeVariants", () => {
  it(
    "reads the stored master, then posts each variant in order with exactly the fake's bytes",
    async () => {
      const fake = fakeOwnerBytesStore();
      const stored = await fake.put({ ...REF, bytes: await photo() });
      const master = fake.get(stored.storagePath)!;
      const { store, sent, logs } = harness((req) => (req.method === "GET" ? new Response(Buffer.from(master), { status: 200 }) : uploaded(req.url)));

      const written = await store.writeVariants(REF);
      expect(written).toEqual(await fake.writeVariants(REF));
      expect(sent.map((r) => [r.method, r.url])).toEqual([["GET", `${DIR}/master.jpg`], ...VARIANTS.map((f) => ["POST", `${DIR}/${f}`])]);
      sent.slice(1).forEach((req, i) => {
        expect(req.headers.get("content-type")).toBe(VARIANTS[i]!.endsWith("avif") ? "image/avif" : "image/webp");
        expect(req.headers.get("x-upsert")).toBe("false");
        expect(Buffer.from(req.body!).equals(Buffer.from(fake.get(`owner-photos/${TENANT}/${MEDIA}/${VARIANTS[i]}`)!)), VARIANTS[i]).toBe(true);
      });
      expect(logs.at(-1)).toMatchObject({ event: "storage.ok", store: "owner", op: "variants", renditions: 6 });
      expectClean(JSON.stringify(logs));
    },
    SLOW,
  );

  it("no master is not_found after the one GET; a stored object that is not our JPEG is malformed_response and nothing is posted", async () => {
    const missing = harness(() => json({ statusCode: "404", error: "not_found" }, 400));
    await refusal(() => missing.store.writeVariants(REF), "not_found");
    expect(missing.sent).toHaveLength(1);

    const odd = harness(() => new Response(Buffer.from("<svg/>"), { status: 200 }));
    await refusal(() => odd.store.writeVariants(REF), "malformed_response");
    expect(odd.sent.map((r) => r.method)).toEqual(["GET"]);
  });
});

describe("read and remove", () => {
  const VARIANT = `owner-photos/${TENANT}/${MEDIA}/1280.webp`;

  it("read GETs exactly the variant with the service-role headers and types it from the path; 404 is null", async () => {
    const body = Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 stored bytes");
    const { store, sent } = harness(() => new Response(body, { status: 200, headers: { "content-type": "text/html" } }));
    const got = await store.read({ tenantId: TENANT, path: VARIANT });
    expect(sent.map((r) => [r.method, r.url])).toEqual([["GET", `${DIR}/1280.webp`]]);
    expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(got?.contentType).toBe("image/webp");
    expect(Buffer.from(got!.bytes).equals(body)).toBe(true);

    const none = harness(() => json({ statusCode: "404", error: "not_found", message: `Object not found ${VARIANT}` }, 400));
    expect(await none.store.read({ tenantId: TENANT, path: VARIANT })).toBeNull();
    expectClean(JSON.stringify(none.logs));
  });

  it("read refuses the master, another tenant's variant and anything outside the bucket before any request", async () => {
    const { store, sent } = harness(() => json({}));
    for (const [tenantId, path] of [
      [TENANT, `owner-photos/${TENANT}/${MEDIA}/master.jpg`],
      [OTHER_TENANT, VARIANT],
      [TENANT, `stock-photos/${MEDIA}/1280.webp`],
      [TENANT, `owner-photos/${TENANT}/${MEDIA}/1280.png`],
    ]) {
      await refusal(() => store.read({ tenantId: tenantId!, path: path! }), "invalid_request");
    }
    expect(sent).toEqual([]);
  });

  it("remove sends one DELETE naming exactly the seven keys of one media id, and refuses a bad id before any request", async () => {
    const { store, sent, logs } = harness(() => json([{ name: "x" }, { name: "y" }]));
    await store.remove(REF);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "DELETE", url: `${BASE}/storage/v1/object/owner-photos` });
    expect(sent[0]!.headers.get("content-type")).toBe("application/json");
    expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(sent[0]!.text!)).toEqual({ prefixes: ["master.jpg", ...VARIANTS].map((f) => `${TENANT}/${MEDIA}/${f}`) });
    expect(logs.at(-1)).toMatchObject({ event: "storage.ok", store: "owner", op: "remove", renditions: 2 });
    expectClean(JSON.stringify(logs));

    const bad = harness(() => json([]));
    await refusal(() => bad.store.remove({ tenantId: TENANT, mediaId: "*" }), "invalid_request");
    expect(bad.sent).toEqual([]);

    const denied = harness(() => json({ statusCode: "403", error: "x", message: `echo ${KEY}` }, 400));
    expectClean((await refusal(() => denied.store.remove(REF), "unauthorized")).message);
  });
});

describe("readThumbnail", () => {
  it(
    "is one GET of this ref's own master, never a write, and returns the fake's thumbnail bytes as WebP",
    async () => {
      const fake = fakeOwnerBytesStore();
      const stored = await fake.put({ ...REF, bytes: await photo() });
      const master = fake.get(stored.storagePath)!;
      const { store, sent, logs } = harness(() => new Response(Buffer.from(master), { status: 200, headers: { "content-type": "text/html" } }));
      const thumb = await store.readThumbnail(REF);
      expect(sent.map((r) => [r.method, r.url])).toEqual([["GET", `${DIR}/master.jpg`]]);
      expect(sent[0]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
      expect(thumb?.contentType).toBe("image/webp");
      expect(Buffer.from(thumb!.bytes).equals(Buffer.from((await fake.readThumbnail(REF))!.bytes))).toBe(true);
      expect(logs.at(-1)).toMatchObject({ event: "storage.ok", store: "owner", op: "thumbnail" });
      expectClean(JSON.stringify(logs));
    },
    SLOW,
  );

  it("no master is null; a stored object that is not our JPEG is malformed_response; a bad ref sends nothing", async () => {
    const missing = harness(() => json({ statusCode: "404", error: "not_found" }, 400));
    expect(await missing.store.readThumbnail(REF)).toBeNull();
    expect(missing.sent).toHaveLength(1);

    const odd = harness(() => new Response(Buffer.from("<svg/>"), { status: 200 }));
    await refusal(() => odd.store.readThumbnail(REF), "malformed_response");

    const bad = harness(() => json({}));
    await refusal(() => bad.store.readThumbnail({ tenantId: "acme", mediaId: MEDIA }), "invalid_request");
    expect(bad.sent).toEqual([]);
  });
});

