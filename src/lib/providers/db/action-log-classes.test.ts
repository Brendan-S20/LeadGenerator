/**
 * INV-28 wave 3 condition W2: the unnotified ops read must list every class
 * `action_log.class` admits. That column is typed by the `action_class` enum,
 * so the set of admitted classes is whatever `supabase/migrations/` makes of
 * that enum. This test derives it from the migration files themselves and
 * compares it with `ACTION_LOG_CLASSES`, the list the read parses against. A
 * migration that adds a class without adding it here fails this test, before
 * any row of the new class could go unalerted. The scratch run in
 * `photos.pg.test.ts` checks the same list against `enum_range` on a
 * migrated database.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_LOG_CLASSES } from "./types";

const MIGRATIONS = join(process.cwd(), "supabase/migrations");

/** SQL with `--` comments removed, so the reversal notes in comments are not read as statements. */
function stripComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

/** The enum's values after applying every migration in order: create, then add value. */
function actionClassesFromMigrations(files: readonly { name: string; sql: string }[]): string[] {
  let values: string[] | null = null;
  for (const file of files) {
    const sql = stripComments(file.sql);
    const created = /create\s+type\s+(?:public\.)?action_class\s+as\s+enum\s*\(([^)]*)\)/i.exec(sql);
    if (created?.[1] !== undefined) values = [...created[1].matchAll(/'([^']+)'/g)].map((m) => m[1] as string);
    for (const added of sql.matchAll(/alter\s+type\s+(?:public\.)?action_class\s+add\s+value\s+(?:if\s+not\s+exists\s+)?'([^']+)'/gi)) {
      if (!values) throw new Error(`${file.name} adds to action_class before it exists`);
      if (!values.includes(added[1] as string)) values.push(added[1] as string);
    }
    // Anything else that reshapes the enum is a change this test cannot model: fail loudly.
    if (/alter\s+type\s+(?:public\.)?action_class\s+(?:rename|drop)/i.test(sql) || /drop\s+type\s+(?:if\s+exists\s+)?(?:public\.)?action_class\b/i.test(sql)) {
      throw new Error(`${file.name} renames or drops action_class; update ACTION_LOG_CLASSES and this parser together`);
    }
  }
  if (!values) throw new Error("no migration creates action_class");
  return values;
}

function migrationFiles(): { name: string; sql: string }[] {
  return readdirSync(MIGRATIONS)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(MIGRATIONS, name), "utf8") }));
}

describe("W2: ACTION_LOG_CLASSES against the migrations", () => {
  it("is exactly the action_class enum the migrations build, in enum order", () => {
    expect(actionClassesFromMigrations(migrationFiles())).toEqual([...ACTION_LOG_CLASSES]);
  });

  it("the parser bites: a migration adding a class the list lacks is caught", () => {
    const files = [...migrationFiles(), { name: "9999_planted.sql", sql: "alter type action_class add value if not exists 'gbp_qa';" }];
    expect(actionClassesFromMigrations(files)).not.toEqual([...ACTION_LOG_CLASSES]);
    expect(actionClassesFromMigrations(files)).toContain("gbp_qa");
  });

  it("the parser ignores commented reversal notes and refuses a live rename", () => {
    const commented = [...migrationFiles(), { name: "9999_note.sql", sql: "-- alter type action_class rename to action_class_old;" }];
    expect(actionClassesFromMigrations(commented)).toEqual([...ACTION_LOG_CLASSES]);
    const live = [...migrationFiles(), { name: "9999_live.sql", sql: "alter type action_class rename to action_class_old;" }];
    expect(() => actionClassesFromMigrations(live)).toThrow(/renames or drops/);
  });
});
