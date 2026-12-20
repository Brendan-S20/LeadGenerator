import { describe, expect, it } from "vitest";
import { checkHost, parsePresent, psqlEnv, READ_QUERY } from "./read";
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

describe("checkHost", () => {
  const no = { NODE_ENV: "test" } as NodeJS.ProcessEnv;
  it.each(["postgresql://u@localhost:5432/d", "postgresql://u@127.0.0.1/d", "postgresql://u@127.4.5.6/d", "postgresql://u@[::1]/d", "postgresql://u@db:5432/d", "postgresql://u@my-postgres_1/d", "postgresql:///d"])("allows %s", (url) => {
    expect(checkHost(url, no)).toEqual({ ok: true });
  });

  it.each([
    "postgresql://u:pw@db.abcdefgh.supabase.co:5432/postgres",
    "postgresql://u:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
    "postgresql://u@10.0.0.5/d",
    "postgresql://u@203.0.113.9/d",
    "postgresql://u@localhost.evil.example/d",
    "postgresql://u@12345/d",
  ])("refuses %s without echoing it", (url) => {
    const r = checkHost(url, no);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const host = new URL(url).hostname;
      expect(r.message).not.toContain(host);
      expect(r.message).not.toContain("pw");
      expect(r.message).toContain("MIGRATION_STATUS_ALLOW_HOSTED=1");
    }
  });

  it("lets a hosted host through only with MIGRATION_STATUS_ALLOW_HOSTED=1", () => {
    const url = "postgresql://u@db.example.supabase.co/postgres";
    expect(checkHost(url, { ...no, MIGRATION_STATUS_ALLOW_HOSTED: "1" })).toEqual({ ok: true });
    expect(checkHost(url, { ...no, MIGRATION_STATUS_ALLOW_HOSTED: "true" }).ok).toBe(false);
  });

  it("refuses an unparseable URL without echoing it", () => {
    const r = checkHost("not a url pw=secret", no);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain("secret");
  });
});
