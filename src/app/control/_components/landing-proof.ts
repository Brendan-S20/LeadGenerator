import { THEME_IDS, type ThemeId } from "@/lib/design/themes";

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
  readonly speed: Readonly<Record<ThemeId, readonly number[]>>;
  /** Designs with a sub-97 run in the previous set, read from that set's files (named in the summary). */
  readonly priorSubBar: readonly ThemeId[];
  /** Page loads in the C2 pass, and requests among them to any host but the page's own. */
  readonly loads: number;
  readonly offHostRequests: number;
}

/**
 * The KK8-R1 pass, 2026-09-29, on the build that ships the INV-9 offer work:
 * the whole working tree exported with no env file (out/kk-landing-v5/proof,
 * build-fingerprint.txt). It replaces the kk4 pass (out/kk-landing-v3/proof,
 * where heritage ran 98, 95, 97 after 98, 96, 98 and row 2 stayed off).
 * Under the rule every design meets the bar here: no run under 97, so the
 * consecutive-set clause (ironwood, harbor and heritage had one in the kk4
 * set) does not bite, and row 2 prints. Row 4 prints: 75 loads, 258
 * requests, none off the page's own host, no CSP entry. Compliance reads the
 * run files before this ships (C1).
 */
export const LANDING_PROOF_RUN: ProofRun | null = {
  date: "2026-09-29",
  build: "The working tree on HEAD fe814b0 with the INV-9 offer work uncommitted; see build-fingerprint.txt",
  runDir: "out/kk-landing-v5/proof",
  speed: {
    ironwood: [100, 100, 100],
    harbor: [99, 99, 99],
    foundry: [100, 99, 100],
    heritage: [99, 100, 100],
    dispatch: [100, 100, 99],
  },
  priorSubBar: ["ironwood", "harbor", "heritage"],
  loads: 75,
  offHostRequests: 0,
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
export function designMeetsBar(run: ProofRun, id: ThemeId): boolean {
  const runs = run.speed[id] ?? [];
  return meetsF1(runs) && !(run.priorSubBar.includes(id) && runs.some((r) => r < 97));
}

/** Row 2's per-design medians, or null when the run is missing, short, or any design misses the bar. */
export function speedRow(run: ProofRun | null = LANDING_PROOF_RUN): { theme: ThemeId; median: number }[] | null {
  if (!run) return null;
  if (!THEME_IDS.every((id) => designMeetsBar(run, id))) return null;
  return THEME_IDS.map((theme) => ({ theme, median: median(run.speed[theme]) }));
}

/** Row 2's figure: one number when every median is equal, else the lowest to the highest. */
export function speedFigure(row: { median: number }[]): string {
  const lo = Math.min(...row.map((r) => r.median));
  const hi = Math.max(...row.map((r) => r.median));
  return lo === hi ? String(lo) : `${lo} to ${hi}`;
}

/** Row 4 prints only from a complete pass with no outside request. */
export function offHostRow(run: ProofRun | null = LANDING_PROOF_RUN): boolean {
  return run !== null && run.loads > 0 && run.offHostRequests === 0;
}

/** The run's date as the page prints it, e.g. "September 29, 2026". A label, not a sentence. */
export function proofDateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1];
  return `${month} ${d}, ${y}`;
}
