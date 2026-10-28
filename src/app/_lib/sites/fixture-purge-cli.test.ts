import { describe, expect, it } from "vitest";
import type { FixturePurgeArgs, FixturePurgeRow } from "@/lib/providers/db/types";
import { runFixturePurgeCli } from "./fixture-purge-cli";

function harness(rows: FixturePurgeRow[] = [], production = true) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: FixturePurgeArgs[] = [];
  return {
    out,
    err,
    calls,
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
    deps: {
      production: () => production,
      run: async (args: FixturePurgeArgs) => {
        calls.push(args);
        return rows;
      },
    },
  };
}

const settle: FixturePurgeRow = { slug: "settle-roofing", tenantId: null, outcome: "would_purge", reasons: ["exception:fact_attestations:26"] };

describe("runFixturePurgeCli (#96)", () => {
  it("is a dry run of the whole allowlist without flags, naming the target first", async () => {
    const h = harness([settle, { slug: "pb-held-law", tenantId: null, outcome: "absent", reasons: ["already_purged"] }]);
    expect(await runFixturePurgeCli([], h.io, h.deps)).toBe(0);
    expect(h.calls).toEqual([{ execute: false }]);
    expect(h.out[0]).toBe("dry run on the production database: nothing is deleted (pass --execute to purge)");
    expect(h.out).toContain("would_purge settle-roofing  exception:fact_attestations:26");
    expect(h.out).toContain("absent      pb-held-law  already_purged");
    expect(h.out.at(-1)).toBe("dry_run: would_purge 1, purged 0, skipped 0, refused 0, absent 1, failed 0");
  });

  it("executes on production only through this allowlisted path, with --execute, announced first", async () => {
    const h = harness([{ ...settle, outcome: "purged" }]);
    expect(await runFixturePurgeCli(["--execute", "--slug", "settle-roofing"], h.io, h.deps)).toBe(0);
    expect(h.calls).toEqual([{ execute: true, slugs: ["settle-roofing"] }]);
    expect(h.out[0]).toMatch(/^EXECUTE on the production database/);
  });

  it("refuses the kept tenants and any unlisted slug before sending anything, dry run or not", async () => {
    for (const argv of [
      ["--slug", "vandenberg-roofing"],
      ["--execute", "--slug", "brendan-test-roofing"],
      ["--execute", "--slug", "alpha-roofing", "--slug", "vandenberg-roofing"],
      ["--slug", "someone-real"],
    ]) {
      const h = harness();
      expect(await runFixturePurgeCli(argv, h.io, h.deps), argv.join(" ")).toBe(2);
      expect(h.calls, argv.join(" ")).toEqual([]);
      expect(h.err[0], argv.join(" ")).toMatch(/^refused: .*nothing was sent/);
    }
  });

  it("refuses unknown flags with usage", async () => {
    for (const argv of [["--force"], ["--slug"], ["--slug", "--execute"], ["execute"]]) {
      const h = harness();
      expect(await runFixturePurgeCli(argv, h.io, h.deps), argv.join(" ")).toBe(2);
      expect(h.calls).toEqual([]);
    }
  });

  it("exits 3 when it cannot run and 1 when a slug failed", async () => {
    const h = harness();
    const code = await runFixturePurgeCli([], h.io, {
      ...h.deps,
      run: async () => {
        throw new TypeError("details that stay out");
      },
    });
    expect(code).toBe(3);
    expect(h.err).toEqual(["could not run: TypeError"]);

    const f = harness([{ slug: "alpha-roofing", tenantId: null, outcome: "failed", reasons: ["sqlstate:P0001"] }]);
    expect(await runFixturePurgeCli(["--execute"], f.io, f.deps)).toBe(1);
  });
});
