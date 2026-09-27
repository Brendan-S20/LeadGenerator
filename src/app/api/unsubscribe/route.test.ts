import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { isSuppressed, readSuppressionEvents } from "@/app/_lib/suppression/store";

// A hoisted override slot so one test can make the route's isSuppressed read
// throw (the cutover guard case, ruling 2026-09-24) while everything else in
// this suite uses the real files store.
const readOverride = vi.hoisted(() => ({ impl: null as null | (() => Promise<boolean>) }));
vi.mock("@/app/_lib/suppression/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/_lib/suppression/store")>();
  return {
    ...actual,
    isSuppressed: (...args: Parameters<typeof actual.isSuppressed>) =>
      readOverride.impl ? readOverride.impl() : actual.isSuppressed(...args),
  };
});
import { buildUnsubscribeUrl } from "@/lib/providers/outbound";
import { GET, POST } from "./route";
import { mintUnsubscribeToken } from "./token";

// Pinned to the files backend, before any store module loads, whatever
// DATA_BACKEND the run carries: this suite reads event files, readSuppressionEvents (files only) and an
// unwritable directory. The postgres path through this route is the INV-25
// proof's job (inv25-proof.test.ts under DATA_BACKEND=postgres, and
// inv25-proof.pg.test.ts against a scratch Postgres). Restored after, for the next file.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const SECRET = "route-test-unsubscribe-secret-0123456789";
let dir: string;
let root: { suppressionRoot: string };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-unsubscribe-"));
  root = { suppressionRoot: join(dir, "suppression") };
  process.env.NORTHLIGHT_SUPPRESSION_DIR = root.suppressionRoot;
  process.env.OUTBOUND_UNSUBSCRIBE_SECRET = SECRET;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_SUPPRESSION_DIR;
  delete process.env.OUTBOUND_UNSUBSCRIBE_SECRET;
});

const ORIGIN = "https://app.customerready.app";
const BASE = `${ORIGIN}/api/unsubscribe`;

/** The link exactly as the outbound provider builds it for the footer. */
async function linkFor(email: string): Promise<{ a: string; t: string; url: string }> {
  const t = await mintUnsubscribeToken(email);
  const url = buildUnsubscribeUrl({ origin: ORIGIN, normalizedEmail: email.trim().toLowerCase(), token: t });
  return { a: new URL(url).searchParams.get("a")!, t, url };
}

/** A bare request: no cookie header, no authorization header, no session. */
function get(query: Record<string, string>): NextRequest {
  const url = new URL(BASE);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return new NextRequest(url, { method: "GET" });
}

function postForm(fields: Record<string, string>, query: Record<string, string> = {}): NextRequest {
  const url = new URL(BASE);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

describe("GET /api/unsubscribe", () => {
  it("renders the one-line confirm page with a POST button and suppresses nothing (scanner prefetch)", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const res = await GET(get({ a, t }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('method="post"');
    expect(body).toContain('action="/api/unsubscribe"');
    expect(body).toContain(`name="a" value="${a}"`);
    expect(body).toContain(`name="t" value="${t}"`);
    expect(body).not.toContain("owner@example.com");
    expect(await isSuppressed("owner@example.com", root)).toBe(false);

    // A scanner that fetches the link three times still suppresses nothing.
    await GET(get({ a, t }));
    await GET(get({ a, t }));
    expect(await isSuppressed("owner@example.com", root)).toBe(false);
  });

  it("renders the same page for a valid and an invalid link, so GET is no validity oracle", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const validBody = (await (await GET(get({ a, t }))).text()).replace(t, "TOKEN");
    const forged = t.slice(0, -4) + "AAAA";
    const forgedBody = (await (await GET(get({ a, t: forged }))).text()).replace(forged, "TOKEN");
    expect(forgedBody).toBe(validBody);
  });

  it("never echoes a parameter that fails the charset gate into the markup", async () => {
    const res = await GET(get({ a: '"><script>alert(1)</script>', t: "x y" }));
    const body = await res.text();
    expect(body).not.toContain("<script>");
    expect(body).toContain('name="a" value=""');
    expect(body).toContain('name="t" value=""');
  });

  it("is noindex, no-store, and sets no cookie", async () => {
    const res = await GET(get({}));
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("POST /api/unsubscribe", () => {
  it("records the suppression synchronously before returning success, with no session or cookie", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const req = postForm({ a, t });
    expect(req.headers.get("cookie")).toBeNull();
    const res = await POST(req);
    // Checked immediately on return: the record is on disk before success.
    expect(await isSuppressed("owner@example.com", root)).toBe(true);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("You are unsubscribed.");
    expect(res.headers.get("set-cookie")).toBeNull();
    const [event] = await readSuppressionEvents("owner@example.com", root);
    expect(event).toMatchObject({ email: "owner@example.com", reason: "unsubscribe", source: "unsubscribe_page" });
  });

  it("appends and returns success even when the read throws (ruling 2026-09-24: the write never waits on a read)", async () => {
    const { a, t } = await linkFor("guarded@example.com");
    readOverride.impl = async () => {
      const err = new Error("backfill required") as Error & { code: string };
      err.code = "suppression_backfill_required";
      throw err;
    };
    try {
      const res = await POST(postForm({ a, t }));
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("You are unsubscribed.");
    } finally {
      readOverride.impl = null;
    }
    // The append happened despite the read refusing, and exactly once.
    expect(await readSuppressionEvents("guarded@example.com", root)).toHaveLength(1);
    expect(await isSuppressed("guarded@example.com", root)).toBe(true);
  });

  it("is idempotent: a second POST returns the same success and records no second event", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const first = await POST(postForm({ a, t }));
    const second = await POST(postForm({ a, t }));
    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(await first.text());
    expect(await readSuppressionEvents("owner@example.com", root)).toHaveLength(1);
  });

  it("honors RFC 8058 one-click: link parameters in the query, List-Unsubscribe=One-Click in the body", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const res = await POST(postForm({ "List-Unsubscribe": "One-Click" }, { a, t }));
    expect(res.status).toBe(200);
    const [event] = await readSuppressionEvents("owner@example.com", root);
    expect(event?.source).toBe("one_click");
  });

  it("gives one identical 400 for every bad link and records nothing", async () => {
    const { a, t } = await linkFor("owner@example.com");
    const victim = (await linkFor("victim@example.com")).a;
    const otherSecret = await mintUnsubscribeToken("owner@example.com", {
      env: { OUTBOUND_UNSUBSCRIBE_SECRET: "some-other-secret-entirely-0123456789" },
    });
    const bodies = new Set<string>();
    const cases: Record<string, string>[] = [
      {},
      { a },
      { t },
      { a, t: "garbage" },
      { a, t: t.slice(0, -4) + "AAAA" },
      { a, t: otherSecret },
      { a: victim, t },
      { a: "!!!", t },
    ];
    for (const fields of cases) {
      const res = await POST(postForm(fields));
      expect(res.status).toBe(400);
      const body = await res.text();
      expect(body).not.toContain("owner@example.com");
      expect(body).not.toContain("victim@example.com");
      bodies.add(body);
    }
    expect(bodies.size).toBe(1);
    expect(await isSuppressed("owner@example.com", root)).toBe(false);
    expect(await isSuppressed("victim@example.com", root)).toBe(false);
  });

  it("refuses when the deployment has no secret, rather than accepting anything", async () => {
    const { a, t } = await linkFor("owner@example.com");
    delete process.env.OUTBOUND_UNSUBSCRIBE_SECRET;
    const res = await POST(postForm({ a, t }));
    expect(res.status).toBe(400);
    expect(await isSuppressed("owner@example.com", root)).toBe(false);
  });

  it("never reports success when the store cannot record", async () => {
    const { a, t } = await linkFor("owner@example.com");
    // A regular file where the store's directory should be: mkdir fails.
    writeFileSync(root.suppressionRoot, "not a directory", "utf8");
    const res = await POST(postForm({ a, t }));
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("Nothing was recorded.");
    expect(body).not.toContain("You are unsubscribed.");
  });
});
