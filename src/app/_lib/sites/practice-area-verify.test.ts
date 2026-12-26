import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { referenceDoc, withReference } from "@/test/reference-docs";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { inMemoryOpsAccounts, type OpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import type { AttestationStore, FactCorrectionRecord } from "./attestations";
import { runFactCorrectionsCli } from "./attestations-cli";
import { runImportCli } from "./import-cli";
import * as postgres from "./postgres";
import {
  currentPracticeAreaSource,
  LEGACY_PRACTICE_AREA_SOURCES,
  PRACTICE_AREA_RULE_LINES,
  PRACTICE_AREA_SOURCES,
  STORED_PRACTICE_AREA_SOURCES,
  verifiedSourceOf,
} from "./practice-area-sources";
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
 *     without a named source, and records the source with the resolution
 *     (0023, `verified_source`);
 *   - the rule is in both commands' help and in docs/11.
 */

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");

describe("the sources", () => {
  it("are the ruling's list, matched by name, case blind, never free text", () => {
    expect(PRACTICE_AREA_SOURCES).toEqual([
      "own website",
      "State bar directory",
      "State insurance regulator lookup",
      "FINRA BrokerCheck",
      "SEC adviser search",
      "State licensing agency lookup",
    ]);
    expect(verifiedSourceOf("state BAR directory")).toBe("State bar directory");
    expect(verifiedSourceOf("  Own Website ")).toBe("own website");
    for (const bad of ["", "the owner said so", "note", "Google", "LinkedIn"]) expect(verifiedSourceOf(bad), bad).toBeNull();
  });

  it("no source on the list names one state (issue #40)", () => {
    for (const source of PRACTICE_AREA_SOURCES) expect(source, source).not.toMatch(/Michigan|DIFS|LARA|licence/);
    for (const line of PRACTICE_AREA_RULE_LINES) expect(line).not.toMatch(/Michigan|DIFS|LARA/);
  });

  it("reads each legacy Michigan name as its state-neutral name, case blind (0031)", () => {
    expect(LEGACY_PRACTICE_AREA_SOURCES).toEqual({
      "State Bar of Michigan directory": "State bar directory",
      "DIFS licence lookup": "State insurance regulator lookup",
      LARA: "State licensing agency lookup",
    });
    expect([...STORED_PRACTICE_AREA_SOURCES]).toEqual([...PRACTICE_AREA_SOURCES, ...Object.keys(LEGACY_PRACTICE_AREA_SOURCES)]);
    expect(verifiedSourceOf("lara")).toBe("State licensing agency lookup");
    expect(verifiedSourceOf(" state bar of michigan directory")).toBe("State bar directory");
    expect(verifiedSourceOf("DIFS licence lookup")).toBe("State insurance regulator lookup");
    for (const source of PRACTICE_AREA_SOURCES) expect(currentPracticeAreaSource(source)).toBe(source);
  });

  it("is written into docs/11 and both commands' help", async () => {
    const doc = referenceDoc("docs/11-running-locally.md").replace(/\s+/g, " ");
    withReference((e) => {
      for (const line of PRACTICE_AREA_RULE_LINES) e(doc).toContain(line.replace(/\s+/g, " "));
    });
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
  let audits: OpsAuditEntry[];
  let accounts: OpsAccounts | null;
  const OPERATOR = { id: "op-1", displayName: "Brendan North", secretScrypt: "x", createdAt: "2026-09-01T00:00:00.000Z", disabledAt: null };
  const run = (argv: string[]) => runImportCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, { db: () => db, roots, accounts: () => accounts });

  function seed(slug: string, area?: string, extra: Record<string, unknown> = {}): void {
    const pdir = join(roots.prospectsRoot, slug);
    mkdirSync(pdir, { recursive: true });
    const facts = JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(join(pdir, "facts.json"), JSON.stringify({ ...facts, ...(area ? { practiceArea: area } : {}), ...extra }));
    copyFileSync(join(FIXTURE, "proof.json"), join(pdir, "proof.json"));
    // Issue #221: a recorded pack, so the import's no-pack warning stays out of these assertions.
    writeFileSync(join(pdir, "vertical.json"), JSON.stringify({ pack: "trades_replacement" }));
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nl-area-import-"));
    roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    db = fakeDb();
    out = [];
    err = [];
    audits = [];
    const base = inMemoryOpsAccounts({ operators: [OPERATOR] });
    accounts = {
      ...base,
      appendAudit: async (entry) => {
        audits.push(entry);
        await base.appendAudit(entry);
      },
    };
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

  it("imports a released area with a named source and a named operator, prints both, and writes one ops_audit row first", async () => {
    seed("pb-books", "accounting");
    // A legacy Michigan name is taken as its state-neutral name: only the new name is printed and written (0031).
    expect(await run(["--verified-source", "LARA", "--operator", "Brendan North", "pb-books"])).toBe(0);
    expect(out).toEqual(["imported        pb-books  practice area accounting, verified against State licensing agency lookup, by Brendan North"]);
    expect((await postgres.loadProspect(db, "pb-books"))?.facts.practiceArea).toBe("accounting");
    expect(audits).toEqual([
      {
        operatorId: "op-1",
        action: "prospect.practice_area",
        target: "pb-books",
        detail: { field: "practiceArea", value: "accounting", source: "State licensing agency lookup", operator: "Brendan North" },
      },
    ]);
  });

  it("refuses a released area with no operator, an unknown or disabled one, or no audit backing, and writes nothing", async () => {
    seed("pb-books", "bookkeeping");
    expect(await run(["--verified-source", "LARA", "pb-books"])).toBe(1);
    expect(out.join("\n")).toContain("--operator");
    expect(await run(["--verified-source", "LARA", "--operator", "Nobody Here", "pb-books"])).toBe(1);
    accounts = inMemoryOpsAccounts({ operators: [{ ...OPERATOR, disabledAt: "2026-09-02T00:00:00.000Z" }] });
    expect(await run(["--verified-source", "LARA", "--operator", "Brendan North", "pb-books"])).toBe(1);
    accounts = null;
    expect(await run(["--verified-source", "LARA", "--operator", "Brendan North", "pb-books"])).toBe(1);
    expect(audits).toEqual([]);
    expect(await db.tenants.getBySlug("pb-books")).toBeNull();
  });

  it("fails closed: when the audit write fails, the area is not written", async () => {
    seed("pb-books", "consulting");
    const base = inMemoryOpsAccounts({ operators: [OPERATOR] });
    accounts = { ...base, appendAudit: async () => Promise.reject(new Error("ops_audit down")) };
    expect(await run(["--verified-source", "own website", "--operator", "Brendan North", "pb-books"])).toBe(1);
    expect(out.join("\n")).toContain("refused         pb-books");
    expect(await db.tenants.getBySlug("pb-books")).toBeNull();
  });

  it("KK28-N1: refuses a licensed title in the name with no matching licence, naming the title and asking for the LARA licence", async () => {
    seed("pb-cpa", undefined, { displayName: "Tally Books CPA" });
    expect(await run(["pb-cpa"])).toBe(1);
    const line = out.join("\n");
    expect(line).toContain("refused         pb-cpa");
    expect(line).toContain("CPA");
    expect(line).toContain("LARA");
    expect(line).not.toContain("Tally Books");
    expect(await db.tenants.getBySlug("pb-cpa")).toBeNull();
  });

  it("warns, and still imports, when it sets an area on a record whose served pack is not professional_b2b", async () => {
    seed("roofer-area", "law");
    const runWith = (pack: string | null) =>
      runImportCli(["roofer-area"], { out: (l) => out.push(l), err: (l) => err.push(l) }, { db: () => db, roots, accounts: () => accounts, servedPack: async () => pack as never });
    expect(await runWith("trades_replacement")).toBe(0);
    expect(err.join("\n")).toContain("WARNING: roofer-area carries a practice area, but its served site is the trades_replacement pack");
    err = [];
    expect(await runWith("professional_b2b")).toBe(0);
    expect(err.join("\n")).not.toContain("WARNING");
    expect(await runWith(null)).toBe(0);
    expect(err.join("\n")).not.toContain("WARNING");
  });

  it("KK28-N1: imports the same name with a CPA licence on record", async () => {
    seed("pb-cpa", undefined, { displayName: "Tally Books CPA", licenses: [{ kind: "Michigan CPA license", number: "1101000000" }] });
    expect(await run(["pb-cpa"])).toBe(0);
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
        resolve: async (_s: string, _id: string, act: { verifiedSource?: string }) => {
          resolved.push(act);
          return { ...row, resolvedAt: "x", resolvedBy: "Brendan North", resolution: "facts_updated", ...(act.verifiedSource ? { verifiedSource: act.verifiedSource } : {}) };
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

  it("with a named source: resolved, and the source (canonical name) is passed to the store with the resolution (0023)", async () => {
    const err: string[] = [];
    const out: string[] = [];
    expect(await runFactCorrectionsCli(argv(["--verified-source", "state licensing agency lookup"]), { out: (l) => out.push(l), err: (l) => err.push(l) }, { store: store(report(["practiceArea", "phone"])) })).toBe(0);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ resolvedBy: "Brendan North", resolution: "facts_updated", verifiedSource: "State licensing agency lookup" });
    expect(out.join("\n")).toContain("verified against State licensing agency lookup");
  });

  it("a legacy Michigan name is taken as its state-neutral name, and only the new name reaches the store (0031)", async () => {
    const out: string[] = [];
    expect(await runFactCorrectionsCli(argv(["--verified-source", "lara"]), { out: (l) => out.push(l), err: () => {} }, { store: store(report(["practiceArea"])) })).toBe(0);
    expect(resolved[0]).toMatchObject({ verifiedSource: "State licensing agency lookup" });
    expect(out.join("\n")).toContain("verified against State licensing agency lookup");
    expect(out.join("\n")).not.toContain("LARA");
  });

  it("a report not naming practiceArea passes no source to the store", async () => {
    const err: string[] = [];
    expect(await runFactCorrectionsCli(argv(), io(err), { store: store(report(["phone"])) })).toBe(0);
    expect(resolved[0]).not.toHaveProperty("verifiedSource");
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

describe("the files store records the source with the resolution", () => {
  it("keeps it on the resolved row and refuses a source outside the list or on a report that does not name the area", async () => {
    const { filesAttestationStore, guardedAttestationStore } = await import("./attestations");
    const dir = mkdtempSync(join(tmpdir(), "nl-area-store-"));
    try {
      const store = guardedAttestationStore(filesAttestationStore(dir));
      const r = await store.corrections.insert("pb-books", { factsVersion: "a".repeat(64), fields: ["phone"], note: "", reportedBy: "acct_x", reportedAt: "2026-10-01T09:00:00.000Z" });
      await expect(
        store.corrections.resolve("pb-books", r.id, { resolvedBy: "Brendan North", resolvedAt: "2026-10-01T10:00:00.000Z", resolution: "facts_updated", verifiedSource: "State licensing agency lookup" }),
      ).rejects.toThrow(/practiceArea/);
      await expect(
        store.corrections.resolve("pb-books", r.id, { resolvedBy: "Brendan North", resolvedAt: "2026-10-01T10:00:00.000Z", resolution: "facts_updated", verifiedSource: "Google" as never }),
      ).rejects.toThrow(/source/);
      const done = await store.corrections.resolve("pb-books", r.id, { resolvedBy: "Brendan North", resolvedAt: "2026-10-01T10:00:00.000Z", resolution: "facts_updated" });
      expect(done).not.toHaveProperty("verifiedSource");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("KK28-N1 at the confirm step", () => {
  it("a licensed title in the name with no matching licence renders the unavailable state; with the licence the step waits as usual", async () => {
    const { loadFactsGate } = await import("@/app/_lib/accounts/fact-confirm");
    const { BusinessFacts } = await import("@/lib/schemas/site");
    const { factsDigest } = await import("./inputs");
    const base = BusinessFacts.parse({ ...(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as object), displayName: "Tally Books CPA" });
    const gateFor = (facts: typeof base) =>
      loadFactsGate("pb-cpa", {
        enabled: true,
        store: { attestations: { listBySlug: async () => [] }, corrections: { listBySlug: async () => [] } } as unknown as AttestationStore,
        loadProspect: async () => ({ slug: "pb-cpa", facts }),
        readServedSite: async () => ({ inputs: { factsSha256: factsDigest(facts) } }) as never,
      });
    expect(await gateFor(base)).toEqual({ kind: "unavailable", reason: "licensed_title_in_name" });
    const licensed = { ...base, licenses: [...base.licenses, { kind: "Michigan CPA license", number: "1101000000" }] };
    expect((await gateFor(licensed)).kind).toBe("needs_confirmation");
  });
});
