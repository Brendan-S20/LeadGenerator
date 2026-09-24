import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DbError, fakeDb, OPS_SIGNIN_FAILURE_WINDOW_MS, type FakeDb } from "@/lib/providers/db";
import { OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import * as gate from "@/app/_lib/ops/gate";
import { OPS_SIGNIN_FAILURE_CAP, setGateStateForTests } from "./gate-state";
import { POST } from "./route";
import { SIGN_IN_FAILED_LINE } from "./sign-in-form";

/**
 * INV-28 clause 4, the failure cap, condition C3. Gate tests, not skippable.
 *
 * The passphrase comparison is wrapped in a spy that still runs the real
 * function, so "refused without the presented value being verified" is
 * proven by the comparison never being called, not inferred from the
 * response. Gate state is a fresh `fakeDb()` per test, installed through the
 * route's own test hook, so these run the same under either DATA_BACKEND.
 * The live table (migration 0009) is not exercised here: 0009 is authored,
 * not applied, when this was written.
 */

vi.mock("@/app/_lib/ops/gate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/ops/gate")>();
  return { ...real, verifyOperatorPassphrase: vi.fn(real.verifyOperatorPassphrase) };
});

const PASSPHRASE = "cedar lantern, slow tide past 9";
const saved = process.env.OPS_TOKEN;
let db: FakeDb;

const verify = vi.mocked(gate.verifyOperatorPassphrase);

beforeEach(() => {
  process.env.OPS_TOKEN = PASSPHRASE;
  expect(PASSPHRASE.length).toBeGreaterThanOrEqual(OPS_TOKEN_MIN_LENGTH);
  verify.mockClear();
});

afterEach(() => {
  setGateStateForTests(null);
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved;
});

function install(seedAges: readonly number[] = []): FakeDb {
  const now = Date.now();
  db = fakeDb({ seed: { opsSigninFailures: seedAges.map((ageMs) => ({ failedAt: new Date(now - ageMs).toISOString() })) } });
  setGateStateForTests(db.opsSigninFailures);
  return db;
}

/** `n` failures spread across the last 23 hours, all inside the window. */
function recent(n: number): number[] {
  return Array.from({ length: n }, (_, i) => 60_000 + i * 60_000);
}

function postReq(passphrase: string): NextRequest {
  return new NextRequest("http://localhost/control/ops/enter", {
    method: "POST",
    body: new URLSearchParams({ passphrase }).toString(),
    headers: { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded" },
  });
}

function sessionCookie(res: Response): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${OPS_SESSION_COOKIE}=`));
}

/** The one failure response: form, failure line, no session, after the fixed delay. */
async function expectRefused(req: NextRequest): Promise<string> {
  const start = performance.now();
  const res = await POST(req);
  expect(performance.now() - start).toBeGreaterThanOrEqual(300);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(sessionCookie(res)).toBeUndefined();
  const html = await res.text();
  expect(html).toContain(SIGN_IN_FAILED_LINE);
  return html;
}

describe("INV-28 clause 4: the cap of 100 failures in 24 hours", () => {
  it("the cap is 100", () => {
    expect(OPS_SIGNIN_FAILURE_CAP).toBe(100);
  });

  it("refuses the 101st attempt without verifying the passphrase, even when it is correct", async () => {
    install(recent(100));
    const count = vi.spyOn(db.opsSigninFailures, "countSince");
    const insert = vi.spyOn(db.opsSigninFailures, "insert");

    const capped = await expectRefused(postReq(PASSPHRASE));

    expect(count).toHaveBeenCalledTimes(1);
    await expect(count.mock.results[0]?.value).resolves.toBe(100);
    expect(verify).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(100);

    // Byte for byte the response a wrong passphrase gets below the cap.
    install(recent(0));
    const wrong = await expectRefused(postReq("not it, not even close at all"));
    expect(capped).toBe(wrong);
  });

  it("writes no row at or above the cap, for a wrong passphrase either", async () => {
    install(recent(100));
    await expectRefused(postReq("a wrong guess that is long enough"));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(100);
  });

  it("counts the 100th failure, then refuses the next attempt uncompared", async () => {
    install(recent(99));
    await expectRefused(postReq("guess number one hundred, wrong"));
    expect(verify).toHaveBeenCalledTimes(1);
    expect(db.counts().opsSigninFailures).toBe(100);

    verify.mockClear();
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(100);
  });

  it("below the cap a correct passphrase signs in and writes no row", async () => {
    install(recent(99));
    const insert = vi.spyOn(db.opsSigninFailures, "insert");
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(303);
    expect(sessionCookie(res)).toBeDefined();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(99);
    // And resets nothing: the counter a success leaves is the one it found.
    expect(await db.opsSigninFailures.countSince(new Date(Date.now() - OPS_SIGNIN_FAILURE_WINDOW_MS))).toBe(99);
  });

  it("rows older than 24 hours stop counting, and the sweep removes them", async () => {
    const stale = Array.from({ length: 150 }, (_, i) => OPS_SIGNIN_FAILURE_WINDOW_MS + 60_000 + i * 1000);
    install([...stale, ...recent(5)]);
    const count = vi.spyOn(db.opsSigninFailures, "countSince");
    const sweep = vi.spyOn(db.opsSigninFailures, "deleteExpired");

    const before = Date.now();
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(303);
    expect(verify).toHaveBeenCalledTimes(1);

    // Sweep first, then count from now minus the 24 hour window.
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(sweep.mock.invocationCallOrder[0]).toBeLessThan(count.mock.invocationCallOrder[0] as number);
    const since = count.mock.calls[0]?.[0] as Date;
    expect(since.getTime()).toBeGreaterThanOrEqual(before - OPS_SIGNIN_FAILURE_WINDOW_MS);
    expect(since.getTime()).toBeLessThanOrEqual(Date.now() - OPS_SIGNIN_FAILURE_WINDOW_MS);
    expect(db.counts().opsSigninFailures).toBe(5);
  });

  it("the insert carries no value from the request", async () => {
    install();
    const insert = vi.spyOn(db.opsSigninFailures, "insert");
    await expectRefused(postReq("presented value that must not travel"));
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]).toEqual([]);
    expect(db.counts().opsSigninFailures).toBe(1);
  });

  it("a body that is not the form is a failure too, and counts", async () => {
    install();
    await expectRefused(
      new NextRequest("http://localhost/control/ops/enter", {
        method: "POST",
        body: JSON.stringify({ passphrase: PASSPHRASE }),
        headers: { host: "localhost:3000", "content-type": "application/json" },
      }),
    );
    expect(db.counts().opsSigninFailures).toBe(1);
  });
});

describe("INV-28 clause 4: the counter fails closed", () => {
  function captureLogs(): string[] {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    return lines;
  }

  it("a countSince error refuses a correct passphrase without verifying it, and logs the kind only", async () => {
    install();
    const lines = captureLogs();
    vi.spyOn(db.opsSigninFailures, "countSince").mockRejectedValue(
      new DbError("upstream", "opsSigninFailures.countSince", { status: 503 }),
    );
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(0);
    expect(lines).toEqual(["[ops] sign-in refused: gate state unavailable (upstream)"]);
  });

  it("a deleteExpired error refuses a correct passphrase without verifying it", async () => {
    install();
    captureLogs();
    vi.spyOn(db.opsSigninFailures, "deleteExpired").mockRejectedValue(new DbError("timeout", "opsSigninFailures.deleteExpired"));
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
  });

  it("a non-DbError throw refuses too, logged as unknown", async () => {
    install();
    const lines = captureLogs();
    vi.spyOn(db.opsSigninFailures, "countSince").mockRejectedValue(new Error(PASSPHRASE));
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(lines).toEqual(["[ops] sign-in refused: gate state unavailable (unknown)"]);
  });

  it("an insert error still refuses with the same response, and the presented value is never logged", async () => {
    install();
    const lines = captureLogs();
    vi.spyOn(db.opsSigninFailures, "insert").mockRejectedValue(new DbError("transport", "opsSigninFailures.insert"));
    const presented = "a guess that should never be logged";
    const html = await expectRefused(postReq(presented));
    expect(html).not.toContain(presented);
    expect(lines).toEqual(["[ops] sign-in refused: gate state unavailable (transport)"]);
    expect(lines.join("\n")).not.toContain(presented);
  });
});
