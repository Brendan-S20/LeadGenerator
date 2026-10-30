import { normalizeReviewEmail, REVIEW_CUSTOMER_NAME_MAX, reviewEmailOk } from "@/lib/providers/db/review-customers";

/**
 * Issue #65: the owner's CSV of past customers. Two columns, name then
 * email, one customer per line, an optional header line. Quoted fields are
 * read the usual way ("Lee, Pat" is one name). Anything else on a line is
 * refused, not guessed at: a third column could be a phone number or a note,
 * and we keep only the name and the address.
 *
 * All or nothing: one bad line refuses the file and names the line, so the
 * owner fixes it and uploads again, and no half list goes out.
 */

export const REVIEW_CSV_MAX_ROWS = 200;
export const REVIEW_CSV_MAX_BYTES = 64 * 1024;

export interface CsvCustomer {
  readonly name: string;
  readonly email: string;
}

export type CsvResult =
  | { readonly ok: true; readonly rows: readonly CsvCustomer[] }
  | { readonly ok: false; readonly reason: "empty" | "too_big" | "too_many" | "lines"; readonly lines?: readonly number[] };

function fields(line: string): string[] | null {
  const out: string[] = [];
  let i = 0;
  while (i <= line.length) {
    let value = "";
    if (line[i] === '"') {
      i++;
      for (;;) {
        if (i >= line.length) return null;
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += line[i++];
      }
      if (i < line.length && line[i] !== ",") return null;
    } else {
      const comma = line.indexOf(",", i);
      const end = comma === -1 ? line.length : comma;
      value = line.slice(i, end);
      if (value.includes('"')) return null;
      i = end;
    }
    out.push(value.trim());
    i++;
  }
  return out;
}

const HEADER = /^name$/i;

export function parseCustomerCsv(text: string): CsvResult {
  if (new TextEncoder().encode(text).length > REVIEW_CSV_MAX_BYTES) return { ok: false, reason: "too_big" };
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  const rows: CsvCustomer[] = [];
  const bad: number[] = [];
  lines.forEach((raw, index) => {
    if (raw.trim() === "") return;
    const cells = fields(raw);
    if (index === 0 && cells && cells.length === 2 && HEADER.test(cells[0]!) && /^e-?mail$/i.test(cells[1]!)) return;
    const name = cells?.[0] ?? "";
    const email = normalizeReviewEmail(cells?.[1] ?? "");
    if (!cells || cells.length !== 2 || name.length < 1 || name.length > REVIEW_CUSTOMER_NAME_MAX || /[<>]/.test(name) || !reviewEmailOk(email)) {
      bad.push(index + 1);
      return;
    }
    rows.push({ name, email });
  });
  if (bad.length > 0) return { ok: false, reason: "lines", lines: bad.slice(0, 5) };
  if (rows.length === 0) return { ok: false, reason: "empty" };
  if (rows.length > REVIEW_CSV_MAX_ROWS) return { ok: false, reason: "too_many" };
  return { ok: true, rows };
}
