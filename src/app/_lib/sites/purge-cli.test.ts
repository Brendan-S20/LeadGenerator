import { describe, expect, it } from "vitest";
import { reportOf, type PurgeOptions } from "./purge";
import { runPurgeCli } from "./purge-cli";

function harness(production = false) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: PurgeOptions[] = [];
  return {
    out,
    err,
    calls,
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) },
    deps: {
      production: () => production,
      run: async (options: PurgeOptions) => {
        calls.push(options);
        return reportOf(options.execute === true, [
          { slug: "old-prospect", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: options.execute ? "purged" : "would_purge", reasons: [] },
          { slug: "held", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: "skipped", reasons: ["claim", "billing_history"] },
        ]);
      },
    },
  };
}

describe("runPurgeCli", () => {
  it("is a dry run without --execute and says so first", async () => {
    const h = harness();
    expect(await runPurgeCli([], h.io, h.deps)).toBe(0);
    expect(h.calls).toEqual([{ execute: false }]);
    expect(h.out[0]).toMatch(/^dry run: nothing is deleted/);
    expect(h.out.at(-1)).toBe("dry_run: would_purge 1, purged 0, skipped 1, failed 0");
    expect(h.out).toContain("skipped     held  purge_after 2026-01-01T00:00:00.000Z  claim,billing_history");
  });

  it("deletes only with --execute, and announces it before running", async () => {
    const h = harness();
    expect(await runPurgeCli(["--execute", "--limit", "5"], h.io, h.deps)).toBe(0);
    expect(h.calls).toEqual([{ execute: true, limit: 5 }]);
    expect(h.out[0]).toMatch(/^EXECUTE:/);
  });

  it("refuses unknown flags and bad limits with usage, running nothing", async () => {
    for (const argv of [["--force"], ["--limit"], ["--limit", "0"], ["--limit", "501"], ["--limit", "ten"], ["execute"]]) {
      const h = harness();
      expect(await runPurgeCli(argv, h.io, h.deps), argv.join(" ")).toBe(2);
      expect(h.calls).toEqual([]);
    }
  });

  it("exits 3 when the purge cannot run, naming only the error class", async () => {
    const h = harness();
    const code = await runPurgeCli([], h.io, {
      production: () => false,
      run: async () => {
        throw new TypeError("details that stay out of the output");
      },
    });
    expect(code).toBe(3);
    expect(h.err).toEqual(["could not run: TypeError"]);
  });

  it("exits 1 when any candidate failed", async () => {
    const h = harness();
    const code = await runPurgeCli(["--execute"], h.io, {
      production: () => false,
      run: async () => reportOf(true, [{ slug: "x", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: "failed", reasons: ["sqlstate:23503"] }]),
    });
    expect(code).toBe(1);
  });

  it("refuses --execute against the production database with exit 4, running nothing (#96)", async () => {
    const h = harness(true);
    expect(await runPurgeCli(["--execute"], h.io, h.deps)).toBe(4);
    expect(h.calls).toEqual([]);
    expect(h.out).toEqual([]);
    expect(h.err[0]).toMatch(/production database.*purge-fixtures/);
  });

  it("still allows a dry run against the production database", async () => {
    const h = harness(true);
    expect(await runPurgeCli([], h.io, h.deps)).toBe(0);
    expect(h.calls).toEqual([{ execute: false }]);
  });

  it("exits 3, running nothing, when the production check itself throws", async () => {
    const h = harness();
    const code = await runPurgeCli(["--execute"], h.io, {
      ...h.deps,
      production: () => {
        throw new RangeError("bad env");
      },
    });
    expect(code).toBe(3);
    expect(h.calls).toEqual([]);
  });
});
