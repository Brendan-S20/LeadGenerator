import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIntakeForm } from "./schema";
import { fromIntakeRow, INTAKE_COLUMNS, IntakeRowRaw, toIntakeRow, TRADE_INTAKE_TABLE } from "./row";

/**
 * Migration 0028 and the row mapping a postgres adapter will use. The schema
 * itself is a scratch-Postgres job; this checks the file's shape and that the
 * columns match the mapping, without a database.
 */

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/0028_trade_intake.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");

function createdColumns(): string[] {
  const body = CODE.match(/create table trade_intake_requests \(([\s\S]*?)\n\);/)?.[1];
  if (!body) throw new Error("no create table in 0028");
  return body
    .split("\n")
    .map((line) => line.trim().match(/^([a-z_]+)\s/)?.[1])
    .filter((name): name is string => Boolean(name));
}

describe("0028_trade_intake.sql", () => {
  it("says NOT APPLIED, that it follows 0029, and how to roll back", () => {
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/applied\s+-- after 0029|after 0029/);
    expect(SQL).toMatch(/drop table if exists trade_intake_requests/);
  });

  it("runs inside a caller's transaction: no BEGIN, COMMIT or CONCURRENTLY", () => {
    expect(CODE).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(CODE).not.toMatch(/concurrently/i);
  });

  it("creates one table, with RLS on, no policy, and only service_role granted", () => {
    expect(CODE.match(/create table/gi)).toHaveLength(1);
    expect(CODE).toMatch(/alter table trade_intake_requests enable row level security;/);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).toMatch(/revoke all on table trade_intake_requests from public, anon, authenticated;/);
    expect(CODE).toMatch(/grant select, insert on table trade_intake_requests to service_role;/);
    expect(CODE).not.toMatch(/grant [^;]* to (anon|authenticated)/i);
  });

  it("is additive: no drop, alter column or update outside the rollback note", () => {
    expect(CODE).not.toMatch(/\bdrop\b/i);
    expect(CODE).not.toMatch(/alter table (?!trade_intake_requests enable row level security)/i);
    expect(CODE).not.toMatch(/^\s*(update|delete|truncate)\s/im);
  });

  it("has exactly the columns the row mapping reads and writes", () => {
    expect(TRADE_INTAKE_TABLE).toBe("trade_intake_requests");
    expect(createdColumns().sort()).toEqual([...INTAKE_COLUMNS].sort());
  });
});

describe("row mapping", () => {
  it("round trips a parsed submission through a row", () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({
      businessName: "North Star HVAC",
      trade: "hvac",
      ownerName: "Lee Park",
      email: "lee@example.com",
      phone: "2315550111",
      acceptsTexts: "on",
      city: "Traverse City",
      towns: "Acme",
      services: "Furnace repair",
      hours: "24 hours, every day",
      emergency: "yes",
      consent: "on",
    }))
      fd.set(k, v);
    const parsed = parseIntakeForm(fd);
    if (parsed.kind !== "valid") throw new Error("fixture is invalid");
    const record = { ...parsed.data, submittedAt: "2026-10-17T12:00:00.000Z" };

    const raw = IntakeRowRaw.parse({ id: "00000000-0000-4000-8000-000000000001", ...toIntakeRow(record), submitted_at: "2026-10-17 12:00:00+00" });
    expect(fromIntakeRow(raw)).toEqual({ ...record, id: "00000000-0000-4000-8000-000000000001", error: null });
  });
});
