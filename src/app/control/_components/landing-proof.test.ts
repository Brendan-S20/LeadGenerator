import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROOF_THEME_IDS } from "./landing-proof";
import { checkNetworkLog, LANDING_PROOF_RUN, NetworkLog, offHostRow, PRE_C2R_RUN_DIR, type NetworkLoad, type ProofRun } from "./landing-proof";

/**
 * docs/03 C2-R: the landing proof's network log records, on every load, the
 * origin it loaded (scheme, host, port) and when the load started and
 * finished, so row 4's date rests on the log and not on file times. The
 * schema requires both; the checker refuses a log without them.
 */

const RUN: ProofRun = {
  date: "2026-10-01",
  build: "x",
  runDir: "out/scratch",
  speed: { ironwood: [100, 100, 100], harbor: [99, 99, 99], foundry: [100, 100, 100], heritage: [100, 100, 100], dispatch: [100, 100, 100] },
  priorSubBar: [],
  loads: 75,
  offHostRequests: 0,
  networkLogStamped: true,
};

function load(theme: (typeof PROOF_THEME_IDS)[number], i: number): NetworkLoad {
  return {
    theme,
    width: 390,
    path: "/",
    origin: { scheme: "http", host: `proof-${theme}.customerready.app`, port: 3000 },
    startedAt: `2026-10-01T10:0${i}:00.000Z`,
    finishedAt: `2026-10-01T10:0${i}:02.512Z`,
    status: 200,
    requests: 4,
    offHost: [],
    csp: 0,
  };
}
const GOOD = PROOF_THEME_IDS.map((t, i) => load(t, i));

/** GOOD with one load changed by `f`, as plain JSON (what the file holds). */
function withLoad(i: number, f: (l: Record<string, unknown>) => void): unknown {
  const log = JSON.parse(JSON.stringify(GOOD)) as Record<string, unknown>[];
  f(log[i] as Record<string, unknown>);
  return log;
}

describe("C2-R: the network log schema", () => {
  it("a stamped log on the record's date passes", () => {
    expect(NetworkLog.safeParse(GOOD).success).toBe(true);
    expect(checkNetworkLog(RUN, GOOD)).toEqual({ ok: true, loads: GOOD });
  });

  it("every load requires its origin and both times: dropping any one, on any load, is refused", () => {
    for (let i = 0; i < GOOD.length; i++) {
      for (const key of ["origin", "startedAt", "finishedAt"]) {
        const log = withLoad(i, (l) => delete l[key]);
        expect(NetworkLog.safeParse(log).success, `${i} ${key}`).toBe(false);
        const checked = checkNetworkLog(RUN, log);
        expect(checked.ok, `${i} ${key}`).toBe(false);
        if (!checked.ok) expect(checked.problems.join(" "), `${i} ${key}`).toContain(`${i}.${key}`);
      }
    }
  });

  it("the origin needs scheme, host and port, and nothing else; a scheme other than http or https is refused", () => {
    for (const key of ["scheme", "host", "port"]) {
      expect(NetworkLog.safeParse(withLoad(0, (l) => delete (l.origin as Record<string, unknown>)[key])).success, key).toBe(false);
    }
    expect(NetworkLog.safeParse(withLoad(0, (l) => ((l.origin as Record<string, unknown>).scheme = "ftp"))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => ((l.origin as Record<string, unknown>).port = "3000"))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.origin = "http://proof-ironwood.customerready.app:3000"))).success).toBe(false);
  });

  it("times are ISO UTC instants, and a load cannot finish before it starts", () => {
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.startedAt = "2026-10-01 10:00:00"))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.startedAt = "2026-10-01T10:00:00+02:00"))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.startedAt = 1790000000000))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.startedAt = "2026-13-45T10:00:00Z"))).success).toBe(false);
    expect(NetworkLog.safeParse(withLoad(0, (l) => (l.finishedAt = "2026-10-01T09:59:59.000Z"))).success).toBe(false);
    expect(NetworkLog.safeParse([]).success).toBe(false);
  });

  it("the pre-C2-R log shape (the kk4 harness: no origin, no times) is refused", () => {
    const legacy = GOOD.map(({ origin: _o, startedAt: _s, finishedAt: _f, ...rest }) => rest);
    expect(checkNetworkLog(RUN, legacy).ok).toBe(false);
  });

  it("the checker refuses a load off its design's proof host, a time off the record's date, a missing design, and counts above the record", () => {
    const bad = (log: unknown, run: ProofRun = RUN) => {
      const c = checkNetworkLog(run, log);
      return c.ok ? [] : c.problems;
    };
    expect(bad(withLoad(1, (l) => ((l.origin as Record<string, unknown>).host = "proof-ironwood.customerready.app")))).toHaveLength(1);
    expect(bad(withLoad(2, (l) => (l.finishedAt = "2026-10-02T00:00:01.000Z")))).toEqual([`2: 2026-10-02T00:00:01.000Z is not on 2026-10-01`]);
    expect(bad(GOOD, { ...RUN, date: "2026-09-29" })).toHaveLength(GOOD.length * 2);
    expect(bad(GOOD.slice(1))).toEqual(["no load of ironwood"]);
    expect(bad(GOOD, { ...RUN, loads: 4 })).toEqual(["5 loads logged, the record says 4"]);
    expect(bad(withLoad(0, (l) => (l.offHost = ["https://fonts.example.com/a.woff2"])))).toEqual(["1 outside requests logged, the record says 0"]);
  });

  it("row 4 needs a stamped log, except on the one pre-C2-R pass; today's record (ll4) is stamped", () => {
    expect(offHostRow(RUN)).toBe(true);
    expect(offHostRow({ ...RUN, networkLogStamped: false })).toBe(false);
    expect(offHostRow({ ...RUN, networkLogStamped: false, runDir: PRE_C2R_RUN_DIR })).toBe(true);
    expect(LANDING_PROOF_RUN?.runDir).toBe("out/ll4-landing-proof/proof");
    expect(LANDING_PROOF_RUN?.runDir).not.toBe(PRE_C2R_RUN_DIR);
    expect(LANDING_PROOF_RUN?.networkLogStamped).toBe(true);
  });

  it("the tracked harness writes origin and both times on every load", () => {
    const script = readFileSync(join(process.cwd(), "scripts/landing-proof-network.mjs"), "utf8");
    expect(script).toContain("origin: originOf(loaded.href)");
    expect(script).toMatch(/const startedAt = new Date\(\)\.toISOString\(\);\s*const res = await p\.goto\(/);
    expect(script).toMatch(/await p\.waitForTimeout\(2000\);\s*const finishedAt = new Date\(\)\.toISOString\(\);/);
  });
});
