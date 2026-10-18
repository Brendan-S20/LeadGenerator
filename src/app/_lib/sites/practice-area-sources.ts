import { PRACTICE_AREAS, PRACTICE_AREAS_HELD_FROM_SALE, type PracticeArea } from "@/lib/schemas/site";

/**
 * docs/03, "Ruling 2026-10-01 (sprint kk27)", item 2 (and item 3): an
 * operator who sets a practice area to a released value (accounting,
 * bookkeeping, consulting), by import or by resolving a report, checks the
 * business's own website or a public registry first, never the owner's note
 * alone, and names the source. If any source shows a held line of work (law,
 * insurance, financial advice), the held value is recorded, even when it is
 * not the main line.
 *
 * The sources are a closed list, matched by name, so the record says which
 * one was checked and never carries page content or free text.
 */

export const PRACTICE_AREA_SOURCES = [
  "own website",
  "State bar directory",
  "State insurance regulator lookup",
  "FINRA BrokerCheck",
  "SEC adviser search",
  "State licensing agency lookup",
] as const;
export type PracticeAreaSource = (typeof PRACTICE_AREA_SOURCES)[number];

/**
 * Migration 0031 (issue #40): the Michigan names 0023 shipped with, and the
 * state-neutral name each now reads as. Rows already stored keep the old
 * name; every read maps it here, and nothing writes it again.
 */
export const LEGACY_PRACTICE_AREA_SOURCES = {
  "State Bar of Michigan directory": "State bar directory",
  "DIFS licence lookup": "State insurance regulator lookup",
  LARA: "State licensing agency lookup",
} as const satisfies Record<string, PracticeAreaSource>;

/** Every name a stored row may carry: the current list, then the legacy names 0031 still admits. */
export const STORED_PRACTICE_AREA_SOURCES = [
  ...PRACTICE_AREA_SOURCES,
  "State Bar of Michigan directory",
  "DIFS licence lookup",
  "LARA",
] as const;
export type StoredPracticeAreaSource = (typeof STORED_PRACTICE_AREA_SOURCES)[number];

/** A stored name, legacy or current, as the current name. */
export function currentPracticeAreaSource(stored: StoredPracticeAreaSource): PracticeAreaSource {
  return (LEGACY_PRACTICE_AREA_SOURCES as Record<string, PracticeAreaSource>)[stored] ?? (stored as PracticeAreaSource);
}

/**
 * The canonical source for an operator's argument or a stored audit detail
 * (case and spacing blind), or null. A legacy name reads as its current
 * name, so nothing written from here carries a legacy name.
 */
export function verifiedSourceOf(raw: string | undefined): PracticeAreaSource | null {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  if (typeof raw !== "string" || norm(raw) === "") return null;
  const stored = STORED_PRACTICE_AREA_SOURCES.find((s) => norm(s) === norm(raw));
  return stored === undefined ? null : currentPracticeAreaSource(stored);
}

/** The ops_audit action an import writes when it sets a released area (ruling kk28 part 3). */
export const PRACTICE_AREA_AUDIT_ACTION = "prospect.practice_area";

export const RELEASED_PRACTICE_AREAS: readonly PracticeArea[] = PRACTICE_AREAS.filter(
  (a) => !(PRACTICE_AREAS_HELD_FROM_SALE as readonly string[]).includes(a),
);

export function isReleasedArea(area: string | undefined): boolean {
  return typeof area === "string" && (RELEASED_PRACTICE_AREAS as readonly string[]).includes(area);
}

/**
 * The rule, as the commands' help and docs/11 state it. A test holds docs/11
 * and both help texts to these exact lines.
 */
export const PRACTICE_AREA_RULE_LINES: readonly string[] = [
  "Practice area (PB1, docs/03 ruling kk27): set accounting, bookkeeping or consulting only after checking the business's own website or a public registry (State bar directory, State insurance regulator lookup, FINRA BrokerCheck or SEC adviser search, State licensing agency lookup), never the owner's note alone, and name the source with --verified-source.",
  "If any source shows law, insurance or financial advice, record that held area, even when it is not the main line of work.",
  `Sources by name: ${PRACTICE_AREA_SOURCES.map((s) => `"${s}"`).join(", ")}.`,
];
