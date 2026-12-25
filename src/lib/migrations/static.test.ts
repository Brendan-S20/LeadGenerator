import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkOrder, gapsIn, LEGACY_TABLES, listMigrationFiles, readMigration, type MigrationFile } from "./static";

const DIR = join(process.cwd(), "supabase/migrations");
const files = listMigrationFiles(DIR);
const file = (name: string, sql: string): MigrationFile => ({ name, number: Number(name.slice(0, 4)), sql });
const reading = (n: number) => readMigration(files.find((f) => f.number === n)!);

/** Numbers that were never used or that live outside this folder. A new gap fails the test below. */
const KNOWN_GAPS = [45, 47, 60, 61, 84];

describe("the migration files, read as text", () => {
  it("has no duplicate number and no new gap", () => {
    expect(checkOrder(files, LEGACY_TABLES).filter((p) => p.kind === "duplicate_number")).toEqual([]);
    // 0088 can merge before 0087 (separate approvals); 87 is then a pending gap, not a new one.
    const pending87 = files.some((f) => f.number === 88) && !files.some((f) => f.number === 87) ? [87] : [];
    // 0089 is on another open branch (#945); 0090 may merge first.
    const pending89 = files.some((f) => f.number === 90) && !files.some((f) => f.number === 89) ? [89] : [];
    expect(gapsIn(files)).toEqual([...KNOWN_GAPS, ...pending87, ...pending89]);
  });

  it("never needs a table that no earlier file creates", () => {
    expect(checkOrder(files, LEGACY_TABLES)).toEqual([]);
  });

  it("pins 0049's own objects and what it builds on", () => {
    const r = reading(49);
    expect(r.createsTables).toEqual(["call_log", "tracking_numbers"]);
    expect(r.needsTables).toEqual(["consent_grants", "tenants"]);
  });

  it("pins 0050 as needing 0049's tracking_numbers", () => {
    expect(reading(50).needsTables).toContain("tracking_numbers");
  });

  it("pins 0086 as standing on tenants alone", () => {
    expect(reading(86)).toMatchObject({ createsTables: ["owner_notice_outbox"], needsTables: ["tenants"] });
  });

  it("is where 0087 (message ids) and 0088 (recording toggle) are checked once they merge", () => {
    const r87 = files.find((f) => f.number === 87);
    const r88 = files.find((f) => f.number === 88);
    if (r87) expect(readMigration(r87).needsTables.every((t) => files.filter((f) => f.number < 87).some((f) => readMigration(f).createsTables.includes(t)))).toBe(true);
    // 0088 toggles recording on 0049's tracking_numbers, so 0049 has to be applied first.
    if (r88) expect(r88.sql).toMatch(/tracking_numbers/);
  });
});

describe("the order check", () => {
  it("fails a file that needs a table nothing earlier made", () => {
    const bad = [file("0001_a.sql", "create table a (id int);"), file("0002_b.sql", "alter table later add column x int;"), file("0003_c.sql", "create table later (id int);")];
    expect(checkOrder(bad)).toEqual([{ kind: "unmet_dependency", file: "0002_b.sql", detail: "needs table later, which no earlier file creates" }]);
  });

  it("accepts a table made and used in the same file, and public-qualified names", () => {
    const ok = [file("0001_a.sql", "create table public.a (id int);\nalter table public.a enable row level security;\ncreate table b (a int references public.a (id));")];
    expect(checkOrder(ok)).toEqual([]);
  });

  it("ignores a table named only in a comment, and Supabase's own auth.users", () => {
    const ok = [file("0001_a.sql", "-- alter table ghost add column x int;\ncreate table a (u uuid references auth.users (id));")];
    expect(checkOrder(ok)).toEqual([]);
  });

  it("flags a repeated number", () => {
    const dup = [file("0001_a.sql", "create table a (id int);"), file("0001_b.sql", "create table b (id int);")];
    expect(checkOrder(dup).map((p) => p.kind)).toEqual(["duplicate_number"]);
  });

  it("reads renames, functions and drops", () => {
    const r = readMigration(file("0001_a.sql", "create table old_t (id int);\nalter table old_t rename to new_t;\ncreate or replace function public.f(x int) returns int language sql as $$ select 1 $$;\ndrop table if exists gone;"));
    expect(r).toMatchObject({ createsTables: ["new_t", "old_t"], createsFunctions: ["f"], dropsTables: ["gone"] });
  });
});
