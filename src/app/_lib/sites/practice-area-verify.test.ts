import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import type { AttestationStore, FactCorrectionRecord } from "./attestations";
import { runFactCorrectionsCli } from "./attestations-cli";
import { runImportCli } from "./import-cli";
import * as postgres from "./postgres";
import { PRACTICE_AREA_RULE_LINES, PRACTICE_AREA_SOURCES, verifiedSourceOf } from "./practice-area-sources";
import type { StoreRoots } from "./store";

/**
 * docs/03, "Ruling 2026-10-01 (sprint kk27)", item 2: a practice area moves
 * to a released value (accounting, bookkeeping, consulting) only after the
 * operator checks the business's own website or a public registry, never the
 * owner's note alone, and names the source. If any source shows a held line
 * of work, the held value is recorded.
 *
 *   - import-prospect refuses a record carrying a released area unless
 *     `--verified-source` names one of the sources, and prints it;
 *   - facts:corrections refuses to resolve a report naming practiceArea
 *     without a named source, and, since 0021's resolution columns cannot
 *     store it, refuses to resolve it at all until they can;
 *   - the rule is in both commands' help and in docs/11.
 */

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

describe("the sources", () => {
  it("are the ruling's list, matched by name, case blind, never free text", () => {
    expect(PRACTICE_AREA_SOURCES).toEqual([
      "own website",
      "State Bar of Michigan directory",
      "DIFS licence lookup",
      "FINRA BrokerCheck",
      "SEC adviser search",
      "LARA",
    ]);
    expect(verifiedSourceOf("lara")).toBe("LARA");
    expect(verifiedSourceOf("  Own Website ")).toBe("own website");
    for (const bad of ["", "the owner said so", "note", "Google", "LinkedIn"]) expect(verifiedSourceOf(bad), bad).toBeNull();
  });

  it("is written into docs/11 and both commands' help", async () => {
    const doc = readFileSync(join(process.cwd(), "docs/11-running-locally.md"), "utf8").replace(/\s+/g, " ");
    for (const line of PRACTICE_AREA_RULE_LINES) expect(doc).toContain(line.replace(/\s+/g, " "));
    const err: string[] = [];
    await runFactCorrectionsCli([], { out: () => {}, err: (l) => err.push(l) }, { store: null });
    await runImportCli([], { out: () => {}, err: (l) => err.push(l) }, { db: () => fakeDb(), roots: { prospectsRoot: "/nonexistent", sitesRoot: "/nonexistent" } });
    const help = err.join("\n");
    expect(help.split(PRACTICE_AREA_RULE_LINES[0]!)).toHaveLength(3);
    expect(help).toContain("--verified-source");
  });
});

describe("import-prospect", () => {
  let dir: string;
  let roots: StoreRoots;
  let db: FakeDb;
  let out: string[];
  let err: string[];
  const run = (argv: string[]) => runImportCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, { db: () => db, roots });

  function seed(slug: string, area?: string): void {
    const pdir = join(roots.prospectsRoot, slug);
    mkdirSync(pdir, { recursive: true });
    const facts = JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(join(pdir, "facts.json"), JSON.stringify(area ? { ...facts, practiceArea: area } : facts));
    copyFileSync(join(FIXTURE, "proof.json"), join(pdir, "proof.json"));
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nl-area-import-"));
    roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    db = fakeDb();
    out = [];
    err = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses a released area without a named source, and writes nothing", async () => {
    seed("pb-books", "bookkeeping");
    expect(await run(["pb-books"])).toBe(1);
    expect(out.join("\n")).toContain("refused         pb-books");
    expect(out.join("\n")).toContain("--verified-source");
    expect(await db.tenants.getBySlug("pb-books")).toBeNull();
  });

  it("refuses a source that is not one of the ruling's", async () => {
    seed("pb-books", "consulting");
    expect(await run(["pb-books", "--verified-source", "the owner's note"])).toBe(2);
    expect(await db.tenants.getBySlug("pb-books")).toBeNull();
  });

  it("imports a released area with a named source, and prints the area and the source", async () => {
    seed("pb-books", "accounting");
    expect(await run(["--verified-source", "LARA", "pb-books"])).toBe(0);
    expect(out).toEqual(["imported        pb-books  practice area accounting, verified against LARA"]);
    expect((await postgres.loadProspect(db, "pb-books"))?.facts.practiceArea).toBe("accounting");
  });

  it("a held area or none needs no source: holding is the safe direction", async () => {
    seed("pb-law", "law");
    seed("roofer");
    expect(await run(["pb-law", "roofer"])).toBe(0);
    expect(out).toEqual(["imported        pb-law  practice area law (held)", "imported        roofer"]);
  });
});

describe("facts:corrections resolve, a report naming practiceArea", () => {
  const SLUG = "pb-books";
  const report = (fields: string[]): FactCorrectionRecord =>
    ({
      id: "c0000000-0000-4000-8000-000000000001",
      factsVersion: "a".repeat(64),
      fields,
      note: "We are a bookkeeper.",
      reportedBy: "acct_x",
      reportedAt: "2026-10-01T09:00:00.000Z",
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
    }) as unknown as FactCorrectionRecord;
  let resolved: unknown[];
  const store = (row: FactCorrectionRecord): AttestationStore =>
    ({
      attestations: { listBySlug: async () => [] },
      corrections: {
        listBySlug: async () => [row],
        resolve: async (_s: string, _id: string, act: unknown) => {
          resolved.push(act);
          return { ...row, resolvedAt: "x", resolvedBy: "Brendan North", resolution: "facts_updated" };
        },
      },
    }) as unknown as AttestationStore;
  const io = (err: string[]) => ({ out: () => {}, err: (l: string) => err.push(l) });
  const argv = (extra: string[] = []) => ["resolve", SLUG, report([]).id, "--outcome", "facts_updated", "--operator", "Brendan North", ...extra];

  beforeEach(() => {
    resolved = [];
  });

  it("without a named source: refused by usage, nothing resolved", async () => {
    const err: string[] = [];
    expect(await runFactCorrectionsCli(argv(), io(err), { store: store(report(["practiceArea"])) })).toBe(2);
    expect(err.join("\n")).toContain("--verified-source");
    expect(resolved).toEqual([]);
  });

  it("with a named source: still refused, because 0021's resolution cannot record the source yet", async () => {
    const err: string[] = [];
    expect(await runFactCorrectionsCli(argv(["--verified-source", "LARA"]), io(err), { store: store(report(["practiceArea", "phone"])) })).toBe(1);
    expect(err.join("\n")).toContain("cannot record the source");
    expect(resolved).toEqual([]);
  });

  it("a source given for a report that does not name practiceArea is refused, so nothing implies it was recorded", async () => {
    const err: string[] = [];
    expect(await runFactCorrectionsCli(argv(["--verified-source", "LARA"]), io(err), { store: store(report(["phone"])) })).toBe(2);
    expect(resolved).toEqual([]);
  });

  it("a report not naming practiceArea resolves exactly as before", async () => {
    const err: string[] = [];
    expect(await runFactCorrectionsCli(argv(), io(err), { store: store(report(["phone"])) })).toBe(0);
    expect(resolved).toHaveLength(1);
  });
});
