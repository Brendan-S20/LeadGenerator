import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { fakeDb, type Db } from "@/lib/providers/db";
import type { OwnerMediaRow, SitePhotoGrantRow } from "@/lib/providers/db/types";
import type { OwnerPhotoMap } from "@/lib/photos/owner";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import * as files from "@/app/_lib/sites/files";
import * as pg from "@/app/_lib/sites/postgres";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import {
  filesAuditSource,
  liveOwnerMap,
  postgresAuditSource,
  runServedGateAudit,
  runServedGateAuditCli,
  ruleLabel,
  UNPRINTABLE_RULE,
  vandenbergLinesIn,
  type ServedGateAuditReport,
  type ServedGateAuditSource,
} from "./served-gate-audit";
import type { ProspectRecord, StoredSite } from "@/app/_lib/sites/store";

/**
 * The stored-version dry run (docs/03, ruling kk20, carried item 2). The
 * audit is proved READ ONLY twice over the same four tenants: against the
 * files backend (every file under the scratch store hashed and timed before
 * and after), and against a fake Db behind a proxy that refuses and records
 * every method that is not a read. Its printed output is held to counts and
 * rule ids: no slug, name, tenant id, URL, token or finding text.
 *
 * The tenants: `a` a clean vandenberg build; `b` the same with an off-origin
 * image and the old "$189 a month" line planted in its served bytes; `c` a
 * version stored without inputs, carrying "up to 84 months"; `d` a prospect
 * with nothing served.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG_A = "audit-clean-roofing";
const SLUG_B = "audit-planted-roofing";
const SLUG_C = "audit-noinputs-roofing";
const SLUG_D = "audit-prospect-roofing";
const SLUGS = [SLUG_A, SLUG_B, SLUG_C, SLUG_D];

const facts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
const record = (slug: string): ProspectRecord => ({ slug, facts: facts(), proof: proof() });

const PLANTED = '<p>A $14,000 roof runs about $189 a month at 9.99% APR over 84 months.</p><img src="https://example.invalid/roof.jpg" alt="">';

let built: Record<string, StoredSite> = {};

function plant(pages: Record<string, string>, html: string): Record<string, string> {
  const home = pages["/"];
  if (!home) throw new Error("the fixture has a home page");
  return { ...pages, "/": home.replace("</body>", `${html}</body>`) };
}

beforeAll(async () => {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  built = {};
  for (const slug of [SLUG_A, SLUG_B, SLUG_C]) {
    const candidate = await buildCandidate({ slug, record: record(slug), stockPort: null, channel: "fixture-replay", startedAt: new Date() });
    if (candidate.status !== "built") throw new Error("the vandenberg fixture should build");
    built[slug] = candidate.site;
  }
  const b = built[SLUG_B]!;
  built[SLUG_B] = { ...b, pages: plant(b.pages, PLANTED) };
  const c = built[SLUG_C]!;
  built[SLUG_C] = { pages: plant(c.pages, "<p>Financing for Up to 84&nbsp;months.</p>"), generation: c.generation };
});

// ------------------------------------------------------------ the store setups

interface FilesStore {
  dir: string;
  roots: { prospectsRoot: string; sitesRoot: string };
  photoRoot: { photosRoot: string };
}

function filesStore(): FilesStore {
  const dir = mkdtempSync(join(tmpdir(), "northlight-gate-audit-"));
  const store: FilesStore = {
    dir,
    roots: { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") },
    photoRoot: { photosRoot: join(dir, "photos") },
  };
  mkdirSync(store.photoRoot.photosRoot, { recursive: true });
  for (const slug of SLUGS) files.saveProspect(record(slug), store.roots);
  for (const slug of [SLUG_A, SLUG_B, SLUG_C]) files.writeStoredSite(slug, built[slug]!, store.roots);
  return store;
}

/** Every file under `dir`: its bytes' digest, size and mtime. Any write, create or delete changes it. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      const st = statSync(p);
      if (entry.isDirectory()) {
        out[`${relative(dir, p)}/`] = `dir ${st.mtimeMs}`;
        walk(p);
      } else out[relative(dir, p)] = `${createHash("sha256").update(readFileSync(p)).digest("hex")} ${st.size} ${st.mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

async function seededFake(): Promise<ReturnType<typeof fakeDb>> {
  const db = fakeDb();
  for (const slug of SLUGS) await pg.saveProspect(db, record(slug));
  for (const slug of [SLUG_A, SLUG_B, SLUG_C]) await pg.writeStoredSite(db, slug, built[slug]!);
  return db;
}

const READ_METHOD = /^(get|list|find|count)[A-Z]/;

/** A Db whose every non-read method throws and is recorded. Reads pass through and are recorded too. */
function readOnlyDb(db: Db, log: { reads: string[]; writes: string[] }): Db {
  return new Proxy(db, {
    get(target, table, receiver) {
      const t: unknown = Reflect.get(target, table, receiver);
      if (t === null || typeof t !== "object") return t;
      return new Proxy(t as object, {
        get(tt, method) {
          const v: unknown = Reflect.get(tt, method);
          if (typeof v !== "function") return v;
          const name = `${String(table)}.${String(method)}`;
          if (READ_METHOD.test(String(method))) {
            return (...args: unknown[]) => {
              log.reads.push(name);
              return (v as (...a: unknown[]) => unknown).apply(tt, args);
            };
          }
          return () => {
            log.writes.push(name);
            return Promise.reject(new Error(`write refused in a read-only audit: ${name}`));
          };
        },
      });
    },
  });
}

function expectTheFourTenants(report: ServedGateAuditReport): void {
  expect(report.tenants).toBe(4);
  expect(report.scanned).toBe(3);
  expect(report.passed).toBe(1);
  expect(report.failed).toBe(1);
  expect(report.notGateable).toEqual({ noInputs: 1, noRecord: 0 });
  expect(report.errored).toEqual({});
  expect(report.factsChanged).toBe(0);
  expect(report.proofChanged).toBe(0);
  expect(report.withOwnerPhotos).toBe(0);
  expect(report.vandenberg).toEqual({ "$189 a month": 1, "up to 84 months": 1, either: 2 });
  const rules = Object.values(report.rules);
  expect(rules.length).toBeGreaterThan(0);
  for (const r of rules) expect(r.versions).toBe(1);
  expect(report.flagged.map((f) => f.reasons.slice().sort())).toEqual(
    expect.arrayContaining([["gate_failed", "vandenberg_line"], ["not_gateable", "vandenberg_line"]]),
  );
  expect(report.flagged).toHaveLength(2);
}

// ------------------------------------------------------------ files backend

describe("files backend: the audit writes nothing", () => {
  let store: FilesStore;
  beforeAll(() => {
    store = filesStore();
  });
  afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

  it("gates every served version and leaves every file byte and mtime as it was", async () => {
    const before = snapshot(store.dir);
    const report = await runServedGateAudit(filesAuditSource(store.roots, store.photoRoot));
    expect(snapshot(store.dir)).toEqual(before);
    expect(report.backend).toBe("files");
    expectTheFourTenants(report);
  });

  it("the clean version passes exactly as gateServedBytes passes it, and the planted one fails as it fails", async () => {
    for (const [slug, passed] of [
      [SLUG_A, true],
      [SLUG_B, false],
    ] as const) {
      const served = files.readServedSite(slug, store.roots)!;
      const rec = files.loadProspect(slug, store.roots)!;
      const direct = gateServedBytes({ inputs: served.inputs!, pages: served.pages, facts: rec.facts, ...(rec.proof ? { proof: rec.proof } : {}) });
      expect(direct.passed).toBe(passed);
    }
  });
});

// ------------------------------------------------------------ postgres backend, fake Db

describe("postgres backend over a fake Db that refuses every write", () => {
  it("reads through the proxy, attempts zero writes, and changes no row", async () => {
    const raw = await seededFake();
    const countsBefore = raw.counts();
    const listedBefore = JSON.stringify(await raw.tenants.listForOps());
    const servedBefore = JSON.stringify(await Promise.all(SLUGS.map((s) => raw.sites.getServed(s))));

    const log = { reads: [] as string[], writes: [] as string[] };
    const report = await runServedGateAudit(postgresAuditSource(() => readOnlyDb(raw, log)));

    expect(log.writes).toEqual([]);
    expect(log.reads.length).toBeGreaterThan(0);
    expect(new Set(log.reads)).toEqual(new Set(["tenants.listForOps", "tenants.getBySlug", "sites.getServed", "stockMedia.listBySlug"]));
    expect(raw.counts()).toEqual(countsBefore);
    expect(JSON.stringify(await raw.tenants.listForOps())).toBe(listedBefore);
    expect(JSON.stringify(await Promise.all(SLUGS.map((s) => raw.sites.getServed(s))))).toBe(servedBefore);
    expect(report.backend).toBe("postgres");
    expectTheFourTenants(report);
  });

  it("the proxy itself refuses a write, so a zero above means none was attempted", async () => {
    const log = { reads: [] as string[], writes: [] as string[] };
    const db = readOnlyDb(await seededFake(), log);
    await expect(db.sites.recordFailure(SLUG_A, { error: "x", at: new Date().toISOString() })).rejects.toThrow(/write refused/);
    await expect(db.tenants.updatePreview(SLUG_A, {})).rejects.toThrow(/write refused/);
    await expect(db.previewPurge.run({ execute: false } as never)).rejects.toThrow(/write refused/);
    expect(log.writes).toEqual(["sites.recordFailure", "tenants.updatePreview", "previewPurge.run"]);
  });

  it("a store that throws mid-scan is counted by error class, and still writes nothing", async () => {
    const raw = await seededFake();
    const log = { reads: [] as string[], writes: [] as string[] };
    const ro = readOnlyDb(raw, log);
    const source: ServedGateAuditSource = {
      ...postgresAuditSource(() => ro),
      served: async (slug) => {
        if (slug === SLUG_A) throw new TypeError(`broken row for ${slug}`);
        return pg.readServedSite(ro, slug);
      },
    };
    const report = await runServedGateAudit(source);
    expect(report.errored).toEqual({ TypeError: 1 });
    expect(report.scanned).toBe(2);
    expect(log.writes).toEqual([]);
  });
});

// ------------------------------------------------------------ owner photos, read live

describe("owner photos are read live, never trusted from the stored map", () => {
  const row = (id: string, status: OwnerMediaRow["reviewStatus"], grant: string): OwnerMediaRow => ({
    id,
    tenantId: "11111111-1111-4111-8111-111111111111",
    slug: SLUG_A,
    slot: "crew",
    storagePath: `t/${id}/master.jpg`,
    altText: "Alt",
    license: "owner_upload",
    reviewStatus: status,
    reviewedAt: null,
    reviewedBy: null,
    consentGrantId: grant,
    photoRequestId: "req",
    width: 1600,
    height: 1200,
    bytes: 1,
    contentSha256: "x",
    clientUploadId: null,
    createdAt: "2026-09-01T00:00:00.000Z",
  });
  const grant = (id: string, revokedAt: string | null) => ({ id, revokedAt }) as unknown as SitePhotoGrantRow;

  it("keeps an approved photo under a live grant and drops withdrawn, revoked and missing ones", async () => {
    const rows: Record<string, OwnerMediaRow> = {
      m1: row("m1", "approved", "g1"),
      m2: row("m2", "withdrawn", "g1"),
      m3: row("m3", "approved", "g2"),
    };
    const grants: Record<string, SitePhotoGrantRow> = { g1: grant("g1", null), g2: grant("g2", "2026-09-20T00:00:00.000Z") };
    const calls: string[] = [];
    const tables = {
      ownerMedia: { getById: async (_s: string, id: string) => (calls.push("ownerMedia.getById"), rows[id] ?? null) },
      sitePhotoGrants: { getById: async (_s: string, id: string) => (calls.push("sitePhotoGrants.getById"), grants[id] ?? null) },
    } as unknown as Pick<PhotoTables, "ownerMedia" | "sitePhotoGrants">;
    const photo = (mediaId: string) => ({ mediaId, slot: "crew", variants: { avif: {}, webp: {} }, width: 1, height: 1, alt: "stale alt" });
    const stored = { crew: photo("m1"), team: photo("m2"), job_single: photo("m3"), storefront: photo("m4") } as unknown as OwnerPhotoMap;

    const live = await liveOwnerMap(SLUG_A, stored, tables);
    expect(Object.keys(live.map)).toEqual(["crew"]);
    expect(live.map.crew?.mediaId).toBe("m1");
    // Rebuilt from the live row, not copied from the stored entry.
    expect(live.map.crew?.alt).toBe("Alt");
    expect(live.notLive).toBe(3);
    expect([...live.rows.keys()]).toEqual(["m1"]);
    expect(calls.every((c) => c.endsWith(".getById"))).toBe(true);
  });
});

// ------------------------------------------------------------ printing

describe("the CLI prints counts and rule ids, never anything that names a tenant", () => {
  let store: FilesStore;
  beforeAll(() => {
    store = filesStore();
  });
  afterAll(() => rmSync(store.dir, { recursive: true, force: true }));

  const run = async (argv: string[], env: Record<string, string | undefined>) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runServedGateAuditCli(argv, env, { out: (l) => out.push(l), err: (l) => err.push(l) }, {
      source: () => filesAuditSource(store.roots, store.photoRoot),
    });
    return { code, out, err, all: [...out, ...err].join("\n") };
  };

  it("refuses with exit 3 and says what it read when DATA_BACKEND is unset or not a backend", async () => {
    const unset = await run([], {});
    expect(unset.code).toBe(3);
    expect(unset.out[0]).toContain("DATA_BACKEND read: (not set)");
    const bad = await run([], { DATA_BACKEND: "sqlite" });
    expect(bad.code).toBe(3);
    expect(bad.out[0]).toContain("(not a backend)");
    expect(bad.all).not.toContain("sqlite");
  });

  it("exits 2 on an unknown argument and reads nothing", async () => {
    expect((await run(["--execute"], { DATA_BACKEND: "files" })).code).toBe(2);
    expect((await run(["--ids-to="], { DATA_BACKEND: "files" })).code).toBe(2);
  });

  it("prints no slug, tenant id, business name, URL, token, address, version id or finding text", async () => {
    const before = snapshot(store.dir);
    const { code, out, all } = await run([], { DATA_BACKEND: "files" });
    expect(snapshot(store.dir)).toEqual(before);
    expect(code).toBe(1);
    expect(out[0]).toContain("DATA_BACKEND read: files");
    expect(out.some((l) => /^ready versions scanned\s+3$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}passed\s+1$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}failed\s+1$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}"\$189 a month"\s+1$/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}"up to 84 months"\s+1$/.test(l))).toBe(true);

    const f = facts();
    const forbidden = [
      ...SLUGS,
      "audit-",
      f.displayName,
      f.tenantId,
      "customerready",
      "http",
      "?k=",
      "@",
      "example.invalid",
      "14,000",
      files.readServedSite(SLUG_A, store.roots)!.ref.slice(0, 12),
      files.readServedSite(SLUG_B, store.roots)!.ref.slice(0, 12),
    ].filter((s): s is string => typeof s === "string" && s.length > 0);
    for (const s of forbidden) expect(all).not.toContain(s);

    // Nothing a finding says about where or what, only its rule id.
    const served = files.readServedSite(SLUG_B, store.roots)!;
    const rec = files.loadProspect(SLUG_B, store.roots)!;
    const findings = gateServedBytes({ inputs: served.inputs!, pages: served.pages, facts: rec.facts, ...(rec.proof ? { proof: rec.proof } : {}) }).qa.findings;
    expect(findings.some((x) => x.severity === "blocker")).toBe(true);
    for (const x of findings) {
      if (x.detail.length > 12) expect(all).not.toContain(x.detail);
      if (x.where.length > 12) expect(all).not.toContain(x.where);
    }
  });

  it("--ids-to writes version ids and reasons only, to a new file, and refuses to overwrite", async () => {
    const path = join(store.dir, "flagged.tsv");
    const first = await run([`--ids-to=${path}`], { DATA_BACKEND: "files" });
    expect(first.code).toBe(1);
    const body = readFileSync(path, "utf8");
    const lines = body.trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{64}\t[a-z_,]+$/);
    for (const s of SLUGS) expect(body).not.toContain(s);
    expect(first.all).not.toContain(path);
    const again = await run([`--ids-to=${path}`], { DATA_BACKEND: "files" });
    expect(again.code).toBe(2);
    expect(existsSync(path)).toBe(true);
  });
});

describe("helpers", () => {
  it("a rule id prints only as a short label", () => {
    expect(ruleLabel("pricing empty-financing-section")).toBe("pricing empty-financing-section");
    expect(ruleLabel('says "$189 a month" on /')).toBe(UNPRINTABLE_RULE);
    expect(ruleLabel("x".repeat(80))).toBe(UNPRINTABLE_RULE);
    expect(ruleLabel(undefined)).toBe(UNPRINTABLE_RULE);
  });

  it("finds the old lines through entities, tags, spacing and case", () => {
    expect([...vandenbergLinesIn({ "/": "<p>about <b>$189</b> a&nbsp;month</p>" })]).toEqual(["$189 a month"]);
    expect([...vandenbergLinesIn({ "/": '<meta content="Up to 84 months">' })]).toEqual(["up to 84 months"]);
    expect([...vandenbergLinesIn({ "/": "<p>9.99% APR, no money down</p>" })]).toEqual([]);
  });
});
