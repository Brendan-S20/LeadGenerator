import { describe, expect, it } from "vitest";
import { parsePresent, psqlEnv, READ_QUERY } from "./read";
import { formatStatus, statusOf } from "./status";
import type { MigrationReading } from "./static";

const r = (number: number, createsTables: string[], createsFunctions: string[] = [], dropsTables: string[] = []): MigrationReading => ({
  name: `${String(number).padStart(4, "0")}_x.sql`,
  number,
  createsTables,
  createsFunctions,
  needsTables: [],
  dropsTables,
  dropsFunctions: [],
});
const present = (tables: string[], functions: string[] = []) => ({ tables: new Set(tables), functions: new Set(functions) });

describe("statusOf", () => {
  it("reads applied, partial, missing and no_objects", () => {
    const rows = statusOf([r(1, ["a"]), r(2, ["b", "c"]), r(3, ["d"]), r(4, [])], present(["a", "b"]));
    expect(rows.map((x) => [x.state, x.found, x.total])).toEqual([["applied", 1, 1], ["partial", 1, 2], ["missing", 0, 1], ["no_objects", 0, 0]]);
  });

  it("counts functions too", () => {
    expect(statusOf([r(1, [], ["f"])], present([], ["f"]))[0]?.state).toBe("applied");
    expect(statusOf([r(1, [], ["f"])], present([]))[0]?.state).toBe("missing");
  });

  it("does not expect a table a later file drops", () => {
    const rows = statusOf([r(1, ["old"]), r(2, ["keep"], [], ["old"])], present(["keep"]));
    expect(rows.map((x) => x.state)).toEqual(["no_objects", "applied"]);
  });

  it("does not expect a function a later file drops", () => {
    const later = { ...r(2, []), dropsFunctions: ["f"] };
    expect(statusOf([r(1, ["a"], ["f"]), later], present(["a"]))[0]?.state).toBe("applied");
  });

  it("prints names, a state and a count, nothing else", () => {
    const out = formatStatus(statusOf([r(1, ["secret_table_name"])], present([])));
    expect(out).toBe("0001_x.sql                                       missing    0/1");
    expect(out).not.toContain("secret_table_name");
  });
});

describe("the read", () => {
  it("is one SELECT and nothing that writes", () => {
    expect(READ_QUERY.trim().toLowerCase().startsWith("select")).toBe(true);
    expect(READ_QUERY).not.toMatch(/\b(insert|update|delete|create|alter|drop|grant|truncate)\b/i);
  });

  it("splits the URL into PG variables, forces read-only, and keeps the URL out of the child's environment", () => {
    const url = "postgresql://user%40x:p%40ss@db.example.test:6543/mydb?sslmode=require";
    const env = psqlEnv(url, {} as NodeJS.ProcessEnv);
    expect(env).toMatchObject({ PGHOST: "db.example.test", PGPORT: "6543", PGUSER: "user@x", PGPASSWORD: "p@ss", PGDATABASE: "mydb", PGSSLMODE: "require" });
    expect(env["PGOPTIONS"]).toContain("default_transaction_read_only=on");
    expect(Object.values(env).some((v) => v === url)).toBe(false);
  });

  it("parses table and function lines", () => {
    const p = parsePresent("t|tenants\nt|sites\nf|owns_tenant\n\n");
    expect([...p.tables].sort()).toEqual(["sites", "tenants"]);
    expect([...p.functions]).toEqual(["owns_tenant"]);
  });
});
