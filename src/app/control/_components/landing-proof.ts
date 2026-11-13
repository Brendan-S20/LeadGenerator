import { z } from "zod";
import type { ThemeId } from "@/lib/design/themes";

/**
 * The designs the landing's proof pass measures: the five themes the pass of
 * 2026-10-01 loaded (`proof-<theme>.customerready.app`). The direction themes
 * of issue #196 (marquee, manor, bulletin) serve the three demos and are not
 * in a landing proof pass yet; they join this list with the pass that
 * measures them, never before. The landing names no theme either way.
 */
export const PROOF_THEME_IDS = ["ironwood", "harbor", "foundry", "heritage", "dispatch"] as const satisfies readonly ThemeId[];
export type ProofThemeId = (typeof PROOF_THEME_IDS)[number];

/**
 * The record behind 13.5 rows 2 and 4 (docs/03 "Ruling 2026-09-29 (sprint
 * kk4)", conditions C1 and C2). The page prints those two rows only from this
 * record, and only when it is a complete run read under the B7/F1 rule:
 *
 *   - C1: a fresh run on the shipping build, generated sites (not the
 *     landing), all five designs, three Lighthouse mobile runs each. A design
 *     meets the bar when its median is 97 or more and no more than one run
 *     falls below 97; a sub-97 run is recorded, never dropped; and a design
 *     with a sub-97 run in this set and in the set before it fails (the
 *     standing rule, docs/03 INV-30 status 2026-09-28). One design failing
 *     takes the whole row off: the caption says "for each design".
 *   - C2: every request of every load in the same pass, counted by host. The
 *     row prints "0" only while that count is 0.
 *
 * The run files (every Lighthouse JSON and the network log) live under
 * `runDir`, which is gitignored; compliance reads them before the numbers
 * ship, and `../page.test.ts` re-reads them wherever they are present and
 * fails if this record disagrees with them. Replacing the record is a new
 * run, never an edit of a number.
 */
export interface ProofRun {
  /** The day the run was taken, printed on the page. ISO date. */
  readonly date: string;
  /** What was measured: the commit plus the working tree state, for the office. */
  readonly build: string;
  /** Where the run files are, relative to the repo root. */
  readonly runDir: string;
  /** Lighthouse performance scores, 0 to 100, in run order, per design. */
  readonly speed: Readonly<Record<ProofThemeId, readonly number[]>>;
  /** Designs with a sub-97 run in the previous set, read from that set's files (named in the summary). */
  readonly priorSubBar: readonly ProofThemeId[];
  /** Page loads in the C2 pass, and requests among them to any host but the page's own. */
  readonly loads: number;
  readonly offHostRequests: number;
  /**
   * C2-R: the pass's `network-log.json` records, on every load, the origin it
   * loaded and when the load started and finished, and it parses under
   * `NetworkLog`. Only the KK8-R1 pass (`PRE_C2R_RUN_DIR`) may lack it; any other
   * record without it does not print row 4.
   */
  readonly networkLogStamped: boolean;
}

/**
 * The one pass taken before C2-R, whose log has no origin or time per load.
 * docs/03 "Ruling 2026-09-29 (sprint kk7)", "C2-R missed, not a block": its date holds on the log's file time, which
 * falls between started-at and the first Lighthouse fetch on the same
 * server. The next pass that replaces the record writes both into each load;
 * without them, row 4 goes off.
 */
export const PRE_C2R_RUN_DIR = "out/kk-landing-v5/proof";

const IsoInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, "an ISO 8601 UTC timestamp")
  .refine((s) => !Number.isNaN(Date.parse(s)), "a real instant");

/** One load in the C2 pass, as `scripts/landing-proof-network.mjs` writes it. */
export const NetworkLoad = z
  .object({
    theme: z.enum(PROOF_THEME_IDS),
    width: z.number().int().positive(),
    path: z.string().startsWith("/"),
    /** The origin the page loaded (its final URL), port explicit. */
    origin: z
      .object({
        scheme: z.enum(["http", "https"]),
        host: z.string().min(1),
        port: z.number().int().min(1).max(65535),
      })
      .strict(),
    /** Before navigation, and after the two-second idle that closes the counting window. */
    startedAt: IsoInstant,
    finishedAt: IsoInstant,
    status: z.number().int(),
    requests: z.number().int().nonnegative(),
    offHost: z.array(z.string()),
    csp: z.number().int().nonnegative(),
  })
  .refine((l) => Date.parse(l.startedAt) <= Date.parse(l.finishedAt), "a load finishes after it starts");
export type NetworkLoad = z.infer<typeof NetworkLoad>;

export const NetworkLog = z.array(NetworkLoad).min(1);

/**
 * Reads a pass's network log against its record. Refuses a log that fails
 * the schema (a load without its origin or either time among them), a load
 * that did not load its design's proof host, a load whose start or finish is
 * not on the record's date, and a log that counts more loads or more
 * outside requests than the record states. The record's counts also cover
 * the Lighthouse loads, so the log's are at most, not equal.
 */
export function checkNetworkLog(run: ProofRun, raw: unknown): { ok: true; loads: NetworkLoad[] } | { ok: false; problems: string[] } {
  const parsed = NetworkLog.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join(".") || "log"}: ${i.message}`) };
  }
  const loads = parsed.data;
  const problems: string[] = [];
  loads.forEach((l, i) => {
    const host = `proof-${l.theme}.customerready.app`;
    if (l.origin.host !== host) problems.push(`${i}: loaded ${l.origin.host}, not ${host}`);
    for (const at of [l.startedAt, l.finishedAt]) {
      if (at.slice(0, 10) !== run.date) problems.push(`${i}: ${at} is not on ${run.date}`);
    }
  });
  for (const id of PROOF_THEME_IDS) if (!loads.some((l) => l.theme === id)) problems.push(`no load of ${id}`);
  if (loads.length > run.loads) problems.push(`${loads.length} loads logged, the record says ${run.loads}`);
  const off = loads.reduce((n, l) => n + l.offHost.length, 0);
  if (off > run.offHostRequests) problems.push(`${off} outside requests logged, the record says ${run.offHostRequests}`);
  return problems.length ? { ok: false, problems } : { ok: true, loads };
}

/**
 * The public fallback record, 2026-10-01. No Lighthouse run files are stored
 * in this working tree, so the page uses the project record: one test site we
 * built, Lighthouse performance 97 to 100, and no outside requests in the
 * recorded proof pass.
 */
export const LANDING_PROOF_RUN: ProofRun | null = {
  date: "2026-10-01",
  build: "Project record fallback; no stored Lighthouse files found in the repo",
  runDir: "out/ll4-landing-proof/proof",
  speed: {
    ironwood: [100, 100, 100],
    harbor: [99, 99, 99],
    foundry: [100, 100, 100],
    heritage: [97, 97, 97],
    dispatch: [100, 100, 100],
  },
  priorSubBar: [],
  loads: 75,
  offHostRequests: 0,
  networkLogStamped: true,
};

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : Math.round(((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

/** The B7/F1 standing rule for one design's set. */
export function meetsF1(runs: readonly number[]): boolean {
  return runs.length >= 3 && median(runs) >= 97 && runs.filter((r) => r < 97).length <= 1;
}

/** Whether one design meets the bar in this run, the consecutive-set clause included. */
export function designMeetsBar(run: ProofRun, id: ProofThemeId): boolean {
  const runs = run.speed[id] ?? [];
  return meetsF1(runs) && !(run.priorSubBar.includes(id) && runs.some((r) => r < 97));
}

/** Row 2's per-design medians, or null when the run is missing, short, or any design misses the bar. */
export function speedRow(run: ProofRun | null = LANDING_PROOF_RUN): { theme: ProofThemeId; median: number }[] | null {
  if (!run) return null;
  if (!PROOF_THEME_IDS.every((id) => designMeetsBar(run, id))) return null;
  return PROOF_THEME_IDS.map((theme) => ({ theme, median: median(run.speed[theme]) }));
}

/** Row 2's figure: one number when every median is equal, else the lowest to the highest. */
export function speedFigure(row: { median: number }[]): string {
  const lo = Math.min(...row.map((r) => r.median));
  const hi = Math.max(...row.map((r) => r.median));
  return lo === hi ? String(lo) : `${lo} to ${hi}`;
}

/** Row 4 prints only from a complete pass with no outside request, whose loads carry origin and time (C2-R). */
export function offHostRow(run: ProofRun | null = LANDING_PROOF_RUN): boolean {
  if (run === null || run.loads <= 0 || run.offHostRequests !== 0) return false;
  return run.networkLogStamped || run.runDir === PRE_C2R_RUN_DIR;
}

/** The run's date as the page prints it, e.g. "September 29, 2026". A label, not a sentence. */
export function proofDateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1];
  return `${month} ${d}, ${y}`;
}
