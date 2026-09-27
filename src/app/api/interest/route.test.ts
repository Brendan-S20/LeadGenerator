import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";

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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-interest-"));
  process.env.NORTHLIGHT_INTEREST_DIR = dir;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_INTEREST_DIR;
});

function postForm(fields: Record<string, string>): NextRequest {
  const body = new URLSearchParams(fields);
  return new NextRequest(new URL("http://app.customerready.app/api/interest"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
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
    expect(res.headers.get("location")).toBe("http://app.customerready.app/?sent=1#get-started");

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(dir, files[0]!), "utf8")) as Record<string, unknown>;
    expect(record.businessName).toBe("Vandenberg Roofing");
    expect(record.email).toBe("owner@vandenberg.example");
    expect(record.city).toBe("Grand Rapids");
    expect(typeof record.submittedAt).toBe("string");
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
