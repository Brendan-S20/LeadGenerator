import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { INTEREST_MAX_BODY_BYTES, INTEREST_PER_CLIENT_PER_HOUR, INTEREST_PER_EMAIL_PER_HOUR } from "./limits";

// The waitlist path, as it ran before /start went live. START_FORM_LIVE is on
// in the committed code (retired.test.ts covers the 410), so it is pinned off
// here with vi.mock only, to keep the retired path's checks honest if it is
// ever turned back off.
vi.mock("@/app/_lib/intake/flag", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/intake/flag")>()),
  START_FORM_LIVE: false,
  WAITLIST_HREF: "#get-started",
}));

// Pinned to the files backend, before any store module loads, whatever
// DATA_BACKEND the run carries: this suite asserts on the files the route writes. The postgres
// path (interest_submissions, 0007) is covered by the interest store's
// postgres suite and its scratch-Postgres test. Restored after, for the next file.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

let dir: string;
let throttleDir: string;
let client = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-interest-"));
  throttleDir = mkdtempSync(join(tmpdir(), "northlight-interest-throttle-"));
  process.env.NORTHLIGHT_INTEREST_DIR = dir;
  process.env.NORTHLIGHT_THROTTLE_DIR = throttleDir;
  client += 1;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(throttleDir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_INTEREST_DIR;
  delete process.env.NORTHLIGHT_THROTTLE_DIR;
});

/** A state is required (ADR-0033); a test that is about another field gets Texas unless it says otherwise. */
function postForm(fields: Record<string, string>, headers: Record<string, string> = {}): NextRequest {
  const body = new URLSearchParams({ state: "TX", ...fields });
  return new NextRequest(new URL("http://customerready.app/api/interest"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `203.0.113.${client}`, ...headers },
    body: body.toString(),
  });
}

describe("POST /api/interest", () => {
  it("writes one JSON file and 303s to /?sent=1#get-started on a valid submission", async () => {
    const res = await POST(postForm({ businessName: "Vandenberg Roofing", email: "owner@vandenberg.example", city: "Grand Rapids" }));
    expect(res.status).toBe(303);
    // The fragment is load bearing, not decoration: the confirmation
    // register renders in place of the form inside `#get-started`, and
    // without it the visitor lands at the top of a long page with no sign
    // that anything happened. Added with the route change 2026-09-23.
    expect(res.headers.get("location")).toBe("http://customerready.app/?sent=1#get-started");

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(dir, files[0]!), "utf8")) as Record<string, unknown>;
    expect(record.businessName).toBe("Vandenberg Roofing");
    expect(record.email).toBe("owner@vandenberg.example");
    expect(record.city).toBe("Grand Rapids");
    expect(record.state).toBe("TX");
    expect(typeof record.submittedAt).toBe("string");
  });

  it("400s without a state, or with one that is not the fifty plus DC, and says to pick one", async () => {
    for (const state of ["", "Ontario", "PR"]) {
      const res = await POST(postForm({ businessName: "Acme", email: "a@b.com", state }));
      expect(res.status, state).toBe(400);
      const body = (await res.json()) as { detail: Array<{ path: string[]; message: string }> };
      expect(body.detail.find((i) => i.path[0] === "state")?.message).toBe("Pick your state.");
    }
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("accepts a submission with no city", async () => {
    const res = await POST(postForm({ businessName: "Bare Listing Co", email: "a@b.com" }));
    expect(res.status).toBe(303);
    const files = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, files[0]!), "utf8")) as Record<string, unknown>;
    expect(record.city).toBeUndefined();
  });

  it("400s on a missing business name", async () => {
    const res = await POST(postForm({ businessName: "", email: "a@b.com" }));
    expect(res.status).toBe(400);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("400s on a malformed email", async () => {
    const res = await POST(postForm({ businessName: "Acme", email: "not-an-email" }));
    expect(res.status).toBe(400);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("400s when email is missing entirely", async () => {
    const res = await POST(postForm({ businessName: "Acme" }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/interest: abuse limits (security review L1)", () => {
  // Mid-window, so a run that straddles the top of an hour cannot open a fresh window mid-test.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-28T10:30:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("415s anything but a urlencoded form, and writes nothing", async () => {
    const json = new NextRequest(new URL("http://customerready.app/api/interest"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ businessName: "Acme", email: "a@b.com" }),
    });
    expect((await POST(json)).status).toBe(415);
    const multipart = new FormData();
    multipart.set("businessName", "Acme");
    multipart.set("email", "a@b.com");
    const mp = new NextRequest(new URL("http://customerready.app/api/interest"), { method: "POST", body: multipart });
    expect((await POST(mp)).status).toBe(415);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("413s an oversized body, and writes nothing", async () => {
    const res = await POST(postForm({ businessName: "Acme", email: "a@b.com", city: "x".repeat(INTEREST_MAX_BODY_BYTES) }));
    expect(res.status).toBe(413);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("400s a field over its cap", async () => {
    expect((await POST(postForm({ businessName: "A".repeat(201), email: "a@b.com" }))).status).toBe(400);
    expect((await POST(postForm({ businessName: "Acme", email: "a@b.com", city: "C".repeat(121) }))).status).toBe(400);
    expect((await POST(postForm({ businessName: "Acme", email: `${"a".repeat(250)}@b.com` }))).status).toBe(400);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it(`429s past ${INTEREST_PER_CLIENT_PER_HOUR} submissions from one client in an hour`, async () => {
    for (let i = 0; i < INTEREST_PER_CLIENT_PER_HOUR; i += 1) {
      expect((await POST(postForm({ businessName: "Acme", email: `a${i}@b.com` }))).status).toBe(303);
    }
    expect((await POST(postForm({ businessName: "Acme", email: "late@b.com" }))).status).toBe(429);
    expect(readdirSync(dir)).toHaveLength(INTEREST_PER_CLIENT_PER_HOUR);
  });

  it(`429s past ${INTEREST_PER_EMAIL_PER_HOUR} submissions for one email in an hour, whatever the client`, async () => {
    for (let i = 0; i < INTEREST_PER_EMAIL_PER_HOUR; i += 1) {
      expect((await POST(postForm({ businessName: "Acme", email: "same@b.com" }, { "x-forwarded-for": `198.51.100.${i}` }))).status).toBe(303);
    }
    expect((await POST(postForm({ businessName: "Acme", email: "SAME@b.com" }, { "x-forwarded-for": "198.51.100.99" }))).status).toBe(429);
  });
});
