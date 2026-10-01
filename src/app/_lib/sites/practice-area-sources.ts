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
  "State Bar of Michigan directory",
  "DIFS licence lookup",
  "FINRA BrokerCheck",
  "SEC adviser search",
  "LARA",
] as const;
export type PracticeAreaSource = (typeof PRACTICE_AREA_SOURCES)[number];

/** The canonical source for an operator's argument (case and spacing blind), or null. */
export function verifiedSourceOf(raw: string | undefined): PracticeAreaSource | null {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  if (typeof raw !== "string" || norm(raw) === "") return null;
  return PRACTICE_AREA_SOURCES.find((s) => norm(s) === norm(raw)) ?? null;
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
  "Practice area (PB1, docs/03 ruling kk27): set accounting, bookkeeping or consulting only after checking the business's own website or a public registry (State Bar of Michigan directory, DIFS licence lookup, FINRA BrokerCheck or SEC adviser search, LARA), never the owner's note alone, and name the source with --verified-source.",
  "If any source shows law, insurance or financial advice, record that held area, even when it is not the main line of work.",
  `Sources by name: ${PRACTICE_AREA_SOURCES.map((s) => `"${s}"`).join(", ")}.`,
];
