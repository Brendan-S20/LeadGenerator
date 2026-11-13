import { describe, expect, it } from "vitest";
import { MetaError } from "./errors";
import { httpMetaProvider } from "./graph";
import { APP, PAGE_TOKEN } from "./mock-meta";

/**
 * Posting to a Page and to Instagram (issue #180) against a mocked Graph
 * API: every call is a POST with the Page token in the Authorization header
 * and a form body, never a token in a URL. No test reaches Meta.
 */

interface Seen {
  method: string;
  url: string;
  auth: string | null;
  body: URLSearchParams;
}

function mock(answers: ((s: Seen) => { status: number; body: unknown } | undefined)[]) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const s: Seen = { method: init?.method ?? "GET", url: String(input), auth: headers.authorization ?? null, body: new URLSearchParams(typeof init?.body === "string" ? init.body : "") };
    seen.push(s);
    for (const a of answers) {
      const hit = a(s);
      if (hit) return new Response(JSON.stringify(hit.body), { status: hit.status, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: { code: 100 } }), { status: 400 });
  }) as typeof fetch;
  return { meta: httpMetaProvider({ config: APP, fetchImpl }), seen };
}

const PAGE = "100200300400500";
const IG = "17841400000000001";

describe("publishPagePost", () => {
  it("a text post goes to /feed with the message and the link", async () => {
    const { meta, seen } = mock([(s) => (s.url.endsWith(`/${PAGE}/feed`) ? { status: 200, body: { id: `${PAGE}_42` } } : undefined)]);
    const out = await meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "New in our shop.", link: "https://t.example/shop" });
    expect(out).toEqual({ id: `${PAGE}_42`, url: `https://www.facebook.com/${PAGE}_42` });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.auth).toBe(`Bearer ${PAGE_TOKEN}`);
    expect(seen[0]!.url).not.toContain(PAGE_TOKEN);
    expect(Object.fromEntries(seen[0]!.body)).toEqual({ message: "New in our shop.", link: "https://t.example/shop" });
  });

  it("a photo post goes to /photos with the approved text exactly as its caption, adding nothing", async () => {
    const { meta, seen } = mock([(s) => (s.url.endsWith(`/${PAGE}/photos`) ? { status: 200, body: { id: "77", post_id: `${PAGE}_77` } } : undefined)]);
    const out = await meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "New in our shop.", link: "https://t.example/shop", photoUrl: "https://t.example/_media/a/1280.webp" });
    expect(out.id).toBe(`${PAGE}_77`);
    expect(Object.fromEntries(seen[0]!.body)).toEqual({ url: "https://t.example/_media/a/1280.webp", caption: "New in our shop.", published: "true" });
  });

  it("refuses before any request: an http link, an empty message, a bad Page id", async () => {
    const { meta, seen } = mock([]);
    await expect(meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "x", link: "http://t.example" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "  " })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: "abc", message: "x" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(seen).toHaveLength(0);
  });

  it("a revoked token is unauthorized; a throttle is rate_limited", async () => {
    const revoked = mock([() => ({ status: 400, body: { error: { code: 190 } } })]);
    await expect(revoked.meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "x" })).rejects.toSatisfy((e: unknown) => e instanceof MetaError && e.kind === "unauthorized");
    const slow = mock([() => ({ status: 400, body: { error: { code: 32 } } })]);
    await expect(slow.meta.publishPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "x" })).rejects.toMatchObject({ kind: "rate_limited" });
  });
});

describe("publishInstagramPhoto", () => {
  it("makes a container, publishes it, then reads the permalink", async () => {
    const { meta, seen } = mock([
      (s) => (s.url.endsWith(`/${IG}/media`) ? { status: 200, body: { id: "9001" } } : undefined),
      (s) => (s.url.endsWith(`/${IG}/media_publish`) ? { status: 200, body: { id: "9002" } } : undefined),
      (s) => (s.url.includes("/9002?fields=permalink") ? { status: 200, body: { permalink: "https://www.instagram.com/p/abc/" } } : undefined),
    ]);
    const out = await meta.publishInstagramPhoto({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "Hi", photoUrl: "https://t.example/p.webp" });
    expect(out).toEqual({ id: "9002", url: "https://www.instagram.com/p/abc/" });
    expect(seen.map((s) => s.method)).toEqual(["POST", "POST", "GET"]);
    expect(Object.fromEntries(seen[0]!.body)).toEqual({ image_url: "https://t.example/p.webp", caption: "Hi" });
    expect(Object.fromEntries(seen[1]!.body)).toEqual({ creation_id: "9001" });
    expect(seen.every((s) => s.auth === `Bearer ${PAGE_TOKEN}` && !s.url.includes(PAGE_TOKEN))).toBe(true);
  });

  it("a failed permalink read leaves the post standing with no link", async () => {
    const { meta } = mock([
      (s) => (s.url.endsWith(`/${IG}/media`) ? { status: 200, body: { id: "9001" } } : undefined),
      (s) => (s.url.endsWith(`/${IG}/media_publish`) ? { status: 200, body: { id: "9002" } } : undefined),
    ]);
    expect(await meta.publishInstagramPhoto({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "Hi", photoUrl: "https://t.example/p.webp" })).toEqual({ id: "9002", url: null });
  });

  it("refuses without a photo or with a caption past 2200 characters, before any request", async () => {
    const { meta, seen } = mock([]);
    await expect(meta.publishInstagramPhoto({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "Hi", photoUrl: "" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(meta.publishInstagramPhoto({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "x".repeat(2201), photoUrl: "https://t.example/p.webp" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(seen).toHaveLength(0);
  });
});

describe("finding a post already up (the idempotency lookup)", () => {
  const SINCE = new Date("2026-11-11T15:00:00Z");

  it("findPagePost matches the exact text at or after the send, through the Authorization header", async () => {
    const { meta, seen } = mock([
      (s) =>
        s.url.includes(`/${PAGE}/published_posts`)
          ? { status: 200, body: { data: [{ id: `${PAGE}_1`, message: "Old post.", created_time: "2026-11-10T09:00:00+0000" }, { id: `${PAGE}_2`, message: "New in our shop.", created_time: "2026-11-11T15:00:05+0000", permalink_url: "https://www.facebook.com/p/2" }] } }
          : undefined,
    ]);
    expect(await meta.findPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "New in our shop.", since: SINCE })).toEqual({ id: `${PAGE}_2`, url: "https://www.facebook.com/p/2" });
    expect(await meta.findPagePost({ pageToken: PAGE_TOKEN, pageId: PAGE, message: "Old post.", since: SINCE })).toBeNull();
    expect(seen[0]!.method).toBe("GET");
    expect(seen[0]!.auth).toBe(`Bearer ${PAGE_TOKEN}`);
    expect(seen[0]!.url).not.toContain(PAGE_TOKEN);
    expect(new URL(seen[0]!.url).searchParams.get("since")).toBe(String(Math.floor((SINCE.getTime() - 60_000) / 1000)));
  });

  it("findInstagramPost matches the exact caption at or after the send", async () => {
    const { meta } = mock([(s) => (s.url.includes(`/${IG}/media?`) ? { status: 200, body: { data: [{ id: "9002", caption: "Hi", timestamp: "2026-11-11T15:00:09+0000", permalink: "https://www.instagram.com/p/abc/" }] } } : undefined)]);
    expect(await meta.findInstagramPost({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "Hi", since: SINCE })).toEqual({ id: "9002", url: "https://www.instagram.com/p/abc/" });
    expect(await meta.findInstagramPost({ pageToken: PAGE_TOKEN, igAccountId: IG, caption: "Hi", since: new Date("2026-11-12T00:00:00Z") })).toBeNull();
  });
});
