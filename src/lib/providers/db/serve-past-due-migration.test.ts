import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { servesPlanState } from "@/app/_lib/publish/publish";

/**
 * Migration 0035 (issue #52): both serving functions answer for a past due
 * plan as well as an active one, and nothing else in either changes. Checked
 * against the bodies 0027 and 0032 created, clause for clause, with only the
 * state test allowed to differ. The schema itself is a scratch-Postgres job;
 * this checks the file without a database.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const read = (name: string) => readFileSync(join(DIR, name), "utf8");
const code = (sql: string) =>
  sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
const SQL = read("0035_serve_past_due.sql");
const CODE = code(SQL);

/** The function body from `create [or replace] function name(` to its closing `$$;`, whitespace collapsed. */
function body(src: string, name: string): string {
  const start = src.search(new RegExp(`create (or replace )?function ${name}\\(`));
  expect(start, name).toBeGreaterThan(-1);
  const end = src.indexOf("$$;", start);
  return src
    .slice(start, end + 3)
    .replace(/create (or replace )?function/, "create function")
    .replace(/\s+/g, " ")
    .trim();
}

const PAST_DUE = "s.state in ('active', 'past_due')";
const ACTIVE = "s.state = 'active'";

describe("0035_serve_past_due.sql", () => {
  it("is the only 0035, follows 0034, and says it is not applied", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0035_"))).toEqual(["0035_serve_past_due.sql"]);
    expect(readdirSync(DIR).filter((f) => /^\d{4}_/.test(f)).sort().at(-1)).toBe("0035_serve_past_due.sql");
    expect(SQL).toMatch(/^-- 0035: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #52/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("resolve_published_tenant is 0032's body with only the state test widened", () => {
    const before = body(code(read("0032_publish_reviews.sql")), "resolve_published_tenant");
    const after = body(CODE, "resolve_published_tenant");
    expect(before).toContain(ACTIVE);
    expect(after).toContain(PAST_DUE);
    expect(after).toBe(before.replace(ACTIVE, PAST_DUE));
  });

  it("resolve_custom_domain is 0027's body with only the state test widened", () => {
    const before = body(code(read("0027_custom_domains.sql")), "resolve_custom_domain");
    const after = body(CODE, "resolve_custom_domain");
    expect(before).toContain(ACTIVE);
    expect(after).toBe(before.replace(ACTIVE, PAST_DUE));
    expect(after).toContain("s.live is true");
  });

  it("keeps the grants and checks them, and documents the way back", () => {
    expect(CODE).not.toMatch(/\bgrant\b|\brevoke\b/);
    expect(CODE).toMatch(/has_function_privilege\('service_role'/);
    expect(CODE).toMatch(/array\['anon', 'authenticated'\]/);
    expect(SQL).toMatch(/-- DOWN \(by hand, restores 0027 and 0032 exactly\)/);
  });

  it("the TypeScript reading of the rule matches: active and past due serve, nothing else does", () => {
    expect(servesPlanState("active")).toBe(true);
    expect(servesPlanState("past_due")).toBe(true);
    for (const state of ["none", "claimed", "canceled"] as const) expect(servesPlanState(state), state).toBe(false);
  });
});
