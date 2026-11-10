import { dayIn } from "@/app/_lib/site-offers/store";
import { CALL_SOURCES, type CallRow, type CallSource } from "@/lib/providers/db/call-tracking";
import { SOURCE_LABELS, STATUS_LABELS, WITHHELD } from "./copy";

/**
 * Issue #11: the call log's filters and its CSV. Dates are days in the
 * business's own zone (ADR-0033), both ends inclusive; the source is one
 * source or all. A malformed value in the query is ignored, never an error.
 */

export interface CallFilter {
  readonly from: string | null;
  readonly to: string | null;
  readonly source: CallSource | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function validDay(v: unknown): string | null {
  if (typeof v !== "string" || !DAY.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

export function parseCallFilter(q: { readonly from?: unknown; readonly to?: unknown; readonly source?: unknown }): CallFilter {
  const source = typeof q.source === "string" && (CALL_SOURCES as readonly string[]).includes(q.source) ? (q.source as CallSource) : null;
  return { from: validDay(q.from), to: validDay(q.to), source };
}

/** The query string for a filter, for the CSV link. */
export function filterQuery(f: CallFilter): string {
  const p = new URLSearchParams();
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.source) p.set("source", f.source);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function filterCalls(rows: readonly CallRow[], f: CallFilter, timeZone: string): CallRow[] {
  return rows.filter((r) => {
    if (f.source && r.source !== f.source) return false;
    if (f.from || f.to) {
      const day = dayIn(timeZone, new Date(r.startedAt));
      if (f.from && day < f.from) return false;
      if (f.to && day > f.to) return false;
    }
    return true;
  });
}

/** "(616) 555-0100" from E.164. */
export function displayPhone(e164: string | null): string {
  if (!e164 || !/^\+1\d{10}$/.test(e164)) return WITHHELD;
  return `(${e164.slice(2, 5)}) ${e164.slice(5, 8)}-${e164.slice(8)}`;
}

/** "2:05", or blank while unknown. */
export function displayDuration(seconds: number | null): string {
  if (seconds === null) return "";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function displayTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * A CSV cell: quoted, quotes doubled, and a leading =, +, - or @ defused so a
 * spreadsheet never runs it. A plain E.164 number is digits after the plus and
 * is left as it is.
 */
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^\+\d{11}$/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const CSV_HEADER = ["Time", "Duration (seconds)", "Caller", "Status", "Source"] as const;

/**
 * Every row as CSV, times in the business's zone with the zone named, the
 * caller in E.164 (or blank when withheld) so it sorts and dials.
 */
export function callLogCsv(rows: readonly CallRow[], timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const lines = [CSV_HEADER.map(cell).join(",")];
  for (const r of rows) {
    const time = `${fmt.format(new Date(r.startedAt)).replace(",", "")} ${timeZone}`;
    lines.push(
      [time, r.durationSeconds === null ? "" : String(r.durationSeconds), r.caller ?? "", STATUS_LABELS[r.status], SOURCE_LABELS[r.source]]
        .map(cell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
