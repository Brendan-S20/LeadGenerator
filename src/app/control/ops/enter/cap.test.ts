import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DbError, fakeDb, OPS_SIGNIN_FAILURE_WINDOW_MS, type FakeDb, type OpsSigninFailuresTable } from "@/lib/providers/db";
import { OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import * as gate from "@/app/_lib/ops/gate";
import { OPS_SIGNIN_FAILURE_CAP, setGateStateForTests } from "./gate-state";
import { POST } from "./route";
import { SIGN_IN_FAILED_LINE } from "./sign-in-form";

/**
 * INV-28 clause 4, the cap, as amended 2026-09-24c: at most 100 passphrase
 * comparisons in any rolling 24 hours, held under concurrency by reserving a
 * row before the body is read and counting again. Condition C3. Gate tests,
 * not skippable.
 *
 * The passphrase comparison is wrapped in a spy that still runs the real
 * function, so "refused without the presented value being compared" is
 * proven by the comparison never being called, not inferred from the
 * response, and "at most 100 comparisons" is the spy's call count. Gate
 * state is a fresh `fakeDb()` per test, installed through the route's own
 * test hook, so these run the same under either DATA_BACKEND. The same
 * scenarios against 0009 on scratch Postgres are `gate-state.pg.test.ts`.
 */

vi.mock("@/app/_lib/ops/gate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/ops/gate")>();
  return { ...real, verifyOperatorPassphrase: vi.fn(real.verifyOperatorPassphrase) };
});

const PASSPHRASE = "cedar lantern, slow tide past 9";
const CAP = OPS_SIGNIN_FAILURE_CAP;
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

/** A fresh fake holding rows at the given ages, installed as gate state (optionally through a wrapper). */
function install(
  seedAges: readonly number[] = [],
  wrap: (table: OpsSigninFailuresTable) => OpsSigninFailuresTable = (t) => t,
): FakeDb {
  const now = Date.now();
  db = fakeDb({ seed: { opsSigninFailures: seedAges.map((ageMs) => ({ failedAt: new Date(now - ageMs).toISOString() })) } });
  setGateStateForTests(wrap(db.opsSigninFailures));
  return db;
}

/** `n` rows spread across the last few hours, all inside the window. */
function recent(n: number): number[] {
  return Array.from({ length: n }, (_, i) => 60_000 + i * 60_000);
}

function form(passphrase: string): string {
  return new URLSearchParams({ passphrase }).toString();
}

function postReq(passphrase: string): NextRequest {
  return new NextRequest("http://localhost/control/ops/enter", {
    method: "POST",
    body: form(passphrase),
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

// ------------------------------------------------ bodies held open

interface Held {
  req: NextRequest;
  /** True once the route has asked for the body, which it does only after admission. */
  reading: () => boolean;
  release: () => void;
}

/**
 * A sign-in whose body the client holds open: the stream yields nothing
 * until `release()`. `highWaterMark: 0` means nothing is pulled until the
 * route reads, so `reading()` marks the moment the route got past the gate.
 */
function heldReq(passphrase: string): Held {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let reading = false;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        reading = true;
        await released;
        controller.enqueue(new TextEncoder().encode(form(passphrase)));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const req = new NextRequest("http://localhost/control/ops/enter", {
    method: "POST",
    body,
    headers: { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded" },
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
  return { req, reading: () => reading, release };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 2));

/**
 * Starts `held` sign-ins, `stagger` false: all at once; true: each only once
 * the one before has either reached the body or been refused. Every body
 * stays open until all have started, then all are released together.
 */
async function race(held: Held[], stagger: boolean): Promise<Response[]> {
  const settled = held.map(() => false);
  const started = (i: number) => (held[i] as Held).reading() || settled[i] === true;
  const responses: Promise<Response>[] = [];
  for (const [i, h] of held.entries()) {
    responses.push(
      POST(h.req).then((res) => {
        settled[i] = true;
        return res;
      }),
    );
    if (stagger) while (!started(i)) await tick();
  }
  while (!held.every((_, i) => started(i))) await tick();
  const blocked = held.filter((h) => h.reading()).length;
  for (const h of held) h.release();
  const out = await Promise.all(responses);
  // Every request that reached the body was blocked there until now.
  expect(blocked).toBe(verify.mock.calls.length);
  return out;
}

/**
 * Deterministic jitter around each gate-state call, so requests interleave in
 * many orders: arrivals spread over 0 to 59 event-loop turns (the sweep, each
 * request's first call) and 0 to 3 turns around every other call. With no
 * spread at all, every request inserts before any counts again and all are
 * refused, which is safe but proves nothing about the admitted ones.
 *
 * The pauses are seeded counts of `setImmediate` turns, not timers, so the
 * interleavings come from the seed alone and the test's run time does not
 * grow with machine load (PR #207: the timer version once timed out in a
 * full parallel run).
 */
function jittered(seed: number): (table: OpsSigninFailuresTable) => OpsSigninFailuresTable {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  const pause = async (maxTurns = 4) => {
    for (let n = Math.floor(next() * maxTurns); n > 0; n--) await turn();
  };
  return (table) => ({
    countSince: async (since) => {
      await pause();
      const n = await table.countSince(since);
      await pause();
      return n;
    },
    insert: async () => {
      await pause();
      await table.insert();
      await pause();
    },
    deleteExpired: async () => {
      await pause(60);
      await table.deleteExpired();
    },
  });
}

const wrong = (i: number) => `wrong guess ${i}, long enough to test`;

// ------------------------------------------------------------ tests

describe("INV-28 clause 4: the cap of 100 comparisons in 24 hours", () => {
  it("the cap is 100", () => {
    expect(CAP).toBe(100);
  });

  it("reserves before it reads: sweep, count, insert, count, then compare", async () => {
    install();
    const sweep = vi.spyOn(db.opsSigninFailures, "deleteExpired");
    const count = vi.spyOn(db.opsSigninFailures, "countSince");
    const insert = vi.spyOn(db.opsSigninFailures, "insert");
    const before = Date.now();
    await expectRefused(postReq(wrong(1)));

    const order = [
      sweep.mock.invocationCallOrder[0],
      count.mock.invocationCallOrder[0],
      insert.mock.invocationCallOrder[0],
      count.mock.invocationCallOrder[1],
      verify.mock.invocationCallOrder[0],
    ] as number[];
    expect(order.every((n) => typeof n === "number")).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(count).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenCalledTimes(1);

    // Both counts are from now minus the 24 hour window.
    for (const [since] of count.mock.calls) {
      expect(since.getTime()).toBeGreaterThanOrEqual(before - OPS_SIGNIN_FAILURE_WINDOW_MS);
      expect(since.getTime()).toBeLessThanOrEqual(Date.now() - OPS_SIGNIN_FAILURE_WINDOW_MS);
    }
    expect(db.counts().opsSigninFailures).toBe(1);
  });

  it("refuses the 101st attempt without comparing, even the correct passphrase, and writes nothing", async () => {
    install(recent(CAP));
    const count = vi.spyOn(db.opsSigninFailures, "countSince");
    const insert = vi.spyOn(db.opsSigninFailures, "insert");

    const capped = await expectRefused(postReq(PASSPHRASE));

    expect(count).toHaveBeenCalledTimes(1);
    await expect(count.mock.results[0]?.value).resolves.toBe(CAP);
    expect(verify).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(CAP);

    // Byte for byte the response a wrong passphrase gets below the cap.
    install();
    const wrongHtml = await expectRefused(postReq(wrong(2)));
    expect(capped).toBe(wrongHtml);
  });

  it("the 100th attempt is compared and keeps its row; the next is refused uncompared", async () => {
    install(recent(CAP - 1));
    await expectRefused(postReq(wrong(3)));
    expect(verify).toHaveBeenCalledTimes(1);
    expect(db.counts().opsSigninFailures).toBe(CAP);

    verify.mockClear();
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(CAP);
  });

  it("a success keeps its one reservation row, deletes nothing and resets nothing", async () => {
    install(recent(CAP - 2));
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(303);
    expect(sessionCookie(res)).toBeDefined();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(db.counts().opsSigninFailures).toBe(CAP - 1);

    // The operator's own sign-ins count: one more success fills the cap, and
    // after that the correct passphrase is refused like any other.
    expect((await POST(postReq(PASSPHRASE))).status).toBe(303);
    expect(db.counts().opsSigninFailures).toBe(CAP);
    verify.mockClear();
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
  });

  it("over the cap on the second count: refused uncompared, and the reservation stays", async () => {
    install(recent(CAP - 1));
    // Another instance's reservation lands between this request's first count and its own insert.
    const table = db.opsSigninFailures;
    const realInsert = table.insert.bind(table);
    vi.spyOn(table, "insert").mockImplementation(async () => {
      await realInsert();
      await realInsert();
    });
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(CAP + 1);
  });

  it("rows older than 24 hours stop counting, and the sweep removes them", async () => {
    const stale = Array.from({ length: 150 }, (_, i) => OPS_SIGNIN_FAILURE_WINDOW_MS + 60_000 + i * 1000);
    install([...stale, ...recent(5)]);
    const res = await POST(postReq(PASSPHRASE));
    expect(res.status).toBe(303);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(db.counts().opsSigninFailures).toBe(6);
  });

  it("the insert carries no value from the request", async () => {
    install();
    const insert = vi.spyOn(db.opsSigninFailures, "insert");
    await expectRefused(postReq("presented value that must not travel"));
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]).toEqual([]);
    expect(db.counts().opsSigninFailures).toBe(1);
  });

  it("a body that is not the form still spends its reservation", async () => {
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

describe("INV-28 clause 4 under concurrency: bodies held open until all have started", () => {
  it("the probe shape: 300 at once over an empty counter compare at most 100", async () => {
    install();
    const held = Array.from({ length: 300 }, (_, i) => heldReq(wrong(i)));
    const responses = await race(held, false);
    expect(verify.mock.calls.length).toBeLessThanOrEqual(CAP);
    expect(responses.every((r) => r.status === 200 && sessionCookie(r) === undefined)).toBe(true);
  });

  it("300 at once with jittered interleavings compare at most 100, and some are compared", async () => {
    install([], jittered(7));
    const held = Array.from({ length: 300 }, (_, i) => heldReq(wrong(i)));
    await race(held, false);
    expect(verify.mock.calls.length).toBeLessThanOrEqual(CAP);
    expect(verify.mock.calls.length).toBeGreaterThan(0);
  });

  it("over k = 40 rows, 100 at once with jitter compare at most 60, and some are compared", async () => {
    install(recent(40), jittered(11));
    const held = Array.from({ length: 100 }, (_, i) => heldReq(wrong(i)));
    await race(held, false);
    expect(verify.mock.calls.length).toBeLessThanOrEqual(CAP - 40);
    expect(verify.mock.calls.length).toBeGreaterThan(0);
  });

  it("the bound is tight: staggered starts over k = 90 compare exactly 10 of 15", async () => {
    install(recent(90));
    const held = Array.from({ length: 15 }, (_, i) => heldReq(wrong(i)));
    await race(held, true);
    expect(verify).toHaveBeenCalledTimes(CAP - 90);
    expect(db.counts().opsSigninFailures).toBe(CAP);
  });
});

describe("INV-28 clause 4: the counter fails closed", () => {
  function captureLogs(): string[] {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    return lines;
  }

  it("a countSince error refuses the correct passphrase without comparing, and logs the kind only", async () => {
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

  it("an error on the second count refuses without comparing, and the reservation stays", async () => {
    install();
    captureLogs();
    const table = db.opsSigninFailures;
    const realCount = table.countSince.bind(table);
    vi.spyOn(table, "countSince")
      .mockImplementationOnce(realCount)
      .mockRejectedValueOnce(new DbError("timeout", "opsSigninFailures.countSince"));
    await expectRefused(postReq(PASSPHRASE));
    expect(verify).not.toHaveBeenCalled();
    expect(db.counts().opsSigninFailures).toBe(1);
  });

  it("an insert error refuses the correct passphrase with zero comparisons, and never logs the value", async () => {
    install();
    const lines = captureLogs();
    const insert = vi.spyOn(db.opsSigninFailures, "insert").mockRejectedValue(new DbError("transport", "opsSigninFailures.insert"));
    const html = await expectRefused(postReq(PASSPHRASE));
    expect(insert).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
    expect(html).not.toContain(PASSPHRASE);
    expect(lines).toEqual(["[ops] sign-in refused: gate state unavailable (transport)"]);
    expect(lines.join("\n")).not.toContain(PASSPHRASE);
  });

  it("a deleteExpired error refuses the correct passphrase without comparing", async () => {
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
});
