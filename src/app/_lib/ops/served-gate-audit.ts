import { existsSync, writeFileSync } from "node:fs";
import type { Finding } from "@/lib/pipeline/qa";
import { decodeEntities, type RenderedGateContext } from "@/lib/pipeline/qa-rendered";
import type { OwnerPhotoMap, OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import type { Db } from "@/lib/providers/db/types";
import { storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { defaultPhotoFilesRoot, filesPhotoTables, type PhotoFilesRoot } from "@/app/_lib/photos/files";
import { gateOwnerPhotos, ownerRenderOf } from "@/app/_lib/photos/promote";
import { photoTablesFrom, type OwnerMediaRow, type PhotoTables } from "@/app/_lib/photos/tables";
import * as files from "@/app/_lib/sites/files";
import { factsDigest, ownerMapOf, proofDigest } from "@/app/_lib/sites/inputs";
import * as pg from "@/app/_lib/sites/postgres";
import { gateServedBytes } from "@/app/_lib/sites/served-gate";
import { defaultRoots, type ProspectRecord, type ServedSite, type StoreRoots } from "@/app/_lib/sites/store";
import { pinnedRecord } from "@/app/_lib/sites/served-facts";

/**
 * The stored-version dry run (docs/03, "Ruling 2026-09-30 (sprint kk20)",
 * carried item 2; Brendan's approval of a READ-ONLY live check, journal
 * 2026-09-30). For every stored ready version, the served one per tenant, it
 * builds the `ServedGateInput` the promote and the regenerate build and runs
 * `gateServedBytes` over the exact stored bytes. It reports counts only.
 *
 * WHAT IS GATED, per version, exactly as the swap paths gate:
 *   - `inputs`: the version's stored inputs (`ServedSite.inputs`);
 *   - `pages`: the stored documents as served (never re-rendered);
 *   - `facts` and `proof`: the prospect record on file now, as the promote's
 *     gate reads them;
 *   - `media` (postgres only): the tenant's stock media rows, mapped as the
 *     regenerate's `stockMedia` dep maps them; files mode passes none, as the
 *     files regenerate does;
 *   - owner photos: when the stored map names any, each is read LIVE (row
 *     and grant, never the stored map), and only a photo still approved under
 *     an unrevoked grant enters the map, rebuilt from its row by the
 *     promote's own `ownerRenderOf`; then `gateOwnerPhotos`, the promote's
 *     gate, which is `gateServedBytes` with those photos placed. A served
 *     photo withdrawn since fails the owner image rule, as it should. The
 *     640 WebP variant is not probed: that is a storage read, not a gate.
 *
 * READ ONLY, by construction: the readers are `listProspectSlugs`,
 * `loadProspect`, `readServedSite` (both backends), `stockMedia.listBySlug`,
 * `ownerMedia.getById` and `sitePhotoGrants.getById`. Each was checked to be
 * a select (postgres) or a file read (files); none touches a timestamp. No
 * regenerate, no promote, no audit row, no email. The one write this module
 * can make is the optional ids file, to a path the operator names, never into
 * a store.
 *
 * WHAT IT PRINTS: counts, and blocker rule ids with counts. Never a slug, a
 * tenant id, a business name, a URL, a token, an address, a version id or any
 * copy text. Finding `where` and `detail` are never read for output: they can
 * quote page copy.
 */

/** The two lines ruling kk16 and kk17 took out of the vandenberg fixture, which stored copies may still carry. */
export const VANDENBERG_LINES = ["$189 a month", "up to 84 months"] as const;
export type VandenbergLine = (typeof VANDENBERG_LINES)[number];

/** What the audit reads. Every method is a read. */
export interface ServedGateAuditSource {
  readonly backend: DataBackend;
  listSlugs(): Promise<string[]>;
  prospect(slug: string): Promise<ProspectRecord | null>;
  served(slug: string): Promise<ServedSite | null>;
  /** The tenant's stock media rows for the credit check. Absent, none are passed (files mode, as the files regenerate). */
  readonly stockMedia?: (slug: string) => Promise<RenderedGateContext["media"]>;
  /** The owner photo tables, resolved only when a version's stored map names a photo. */
  ownerTables(): Pick<PhotoTables, "ownerMedia" | "sitePhotoGrants">;
}

export function filesAuditSource(roots: StoreRoots = defaultRoots(), photoRoot: PhotoFilesRoot = defaultPhotoFilesRoot()): ServedGateAuditSource {
  return {
    backend: "files",
    listSlugs: async () => files.listProspectSlugs(roots),
    prospect: async (slug) => pinnedRecord(files.loadProspect(slug, roots)),
    served: async (slug) => files.readServedSite(slug, roots),
    ownerTables: () => filesPhotoTables(async (slug) => files.loadProspect(slug, roots)?.facts.tenantId ?? null, photoRoot),
  };
}

/** `db` is resolved on first use, so a files run never needs a key. */
export function postgresAuditSource(dbOf: () => Db = storeDb): ServedGateAuditSource {
  let db: Db | null = null;
  const get = (): Db => (db ??= dbOf());
  return {
    backend: "postgres",
    listSlugs: () => pg.listProspectSlugs(get()),
    prospect: async (slug) => pinnedRecord(await pg.loadProspect(get(), slug)),
    served: (slug) => pg.readServedSite(get(), slug),
    // The regenerate's own mapping (`src/app/_lib/ops/generation-write.ts`, `stockMedia`).
    stockMedia: async (slug) =>
      (await get().stockMedia.listBySlug(slug)).map((m) => ({
        id: m.id,
        photographerName: m.photographerName,
        providerPageUrl: m.providerPageUrl,
        altText: m.altText,
      })),
    ownerTables: () => photoTablesFrom(get()),
  };
}

export function auditSourceFor(backend: DataBackend): ServedGateAuditSource {
  return backend === "files" ? filesAuditSource() : postgresAuditSource();
}

/**
 * The stored map's photos that are still live: row approved, grant present
 * and unrevoked, rebuilt from the live row by `ownerRenderOf` (the promote's
 * builder), at the kind the stored map placed it. Reads only.
 */
export async function liveOwnerMap(
  slug: string,
  stored: OwnerPhotoMap,
  tables: Pick<PhotoTables, "ownerMedia" | "sitePhotoGrants">,
): Promise<{ map: OwnerPhotoMap; rows: Map<string, OwnerMediaRow>; notLive: number }> {
  const map: Partial<Record<SlotKind, OwnerPhotoRender>> = {};
  const rows = new Map<string, OwnerMediaRow>();
  let notLive = 0;
  for (const [kind, photo] of Object.entries(stored) as [SlotKind, OwnerPhotoRender][]) {
    const row = await tables.ownerMedia.getById(slug, photo.mediaId);
    const grant = row ? await tables.sitePhotoGrants.getById(slug, row.consentGrantId) : null;
    if (row && row.reviewStatus === "approved" && grant && grant.revokedAt === null) {
      map[kind] = ownerRenderOf(row, kind);
      rows.set(row.id, row);
    } else {
      notLive += 1;
    }
  }
  return { map, rows, notLive };
}

/**
 * Lower case, entities decoded (`&nbsp;` too), whitespace collapsed; three
 * ways: markup kept (attributes, JSON-LD), tags read as a space, and tags
 * removed (a phrase split by an inline tag).
 */
export function servedText(html: string): string {
  const decode = (s: string) => decodeEntities(s.replace(/&nbsp;?/gi, " "));
  const norm = (s: string) => decode(s).replace(/[    ]/g, " ").replace(/\s+/g, " ").toLowerCase();
  return [norm(html), norm(html.replace(/<[^>]*>/g, " ")), norm(html.replace(/<[^>]*>/g, ""))].join("\n");
}

export function vandenbergLinesIn(pages: Readonly<Record<string, string>>): Set<VandenbergLine> {
  const found = new Set<VandenbergLine>();
  for (const html of Object.values(pages)) {
    const text = servedText(html);
    for (const line of VANDENBERG_LINES) if (text.includes(line)) found.add(line);
  }
  return found;
}

const RULE_LABEL = /^[A-Za-z0-9][A-Za-z0-9 _.:/-]{0,63}$/;
export const UNPRINTABLE_RULE = "(rule id not printable)";

/** A rule id fit to print: a short label, or a fixed placeholder. Never finding text. */
export function ruleLabel(rule: unknown): string {
  return typeof rule === "string" && RULE_LABEL.test(rule) ? rule : UNPRINTABLE_RULE;
}

const ERROR_LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** An error's class name, never its message (the message can carry a slug). */
export function errorClass(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  return ERROR_LABEL.test(err.name) ? err.name : "Error";
}

export type FlagReason = "gate_failed" | "not_gateable" | "vandenberg_line";

export interface ServedGateAuditReport {
  readonly backend: DataBackend;
  /** Tenant slugs the store lists, prospects included. */
  readonly tenants: number;
  /** Stored ready versions read (one served version per tenant at most). */
  readonly scanned: number;
  readonly passed: number;
  readonly failed: number;
  readonly notGateable: { readonly noInputs: number; readonly noRecord: number };
  /** Versions or tenants whose read threw, by error class. */
  readonly errored: Readonly<Record<string, number>>;
  readonly factsChanged: number;
  readonly proofChanged: number;
  readonly withOwnerPhotos: number;
  readonly ownerPhotosNotLive: number;
  /** Blocker rule id to { findings, versions }. */
  readonly rules: Readonly<Record<string, { findings: number; versions: number }>>;
  readonly vandenberg: Readonly<Record<VandenbergLine, number>> & { readonly either: number };
  /** Version ids (ref) flagged, with why. Never printed; only written by `--ids-to`. */
  readonly flagged: ReadonlyArray<{ readonly id: string; readonly reasons: readonly FlagReason[] }>;
}

export async function runServedGateAudit(source: ServedGateAuditSource): Promise<ServedGateAuditReport> {
  const slugs = await source.listSlugs();
  let scanned = 0;
  let passed = 0;
  let failed = 0;
  let noInputs = 0;
  let noRecord = 0;
  let factsChanged = 0;
  let proofChanged = 0;
  let withOwnerPhotos = 0;
  let ownerPhotosNotLive = 0;
  const errored: Record<string, number> = {};
  const rules: Record<string, { findings: number; versions: number }> = {};
  const vandenberg: Record<VandenbergLine, number> = { "$189 a month": 0, "up to 84 months": 0 };
  let either = 0;
  const flagged: { id: string; reasons: FlagReason[] }[] = [];

  for (const slug of slugs) {
    let served: ServedSite | null;
    try {
      served = await source.served(slug);
    } catch (err) {
      const k = errorClass(err);
      errored[k] = (errored[k] ?? 0) + 1;
      continue;
    }
    if (!served) continue;
    scanned += 1;
    const reasons: FlagReason[] = [];

    const lines = vandenbergLinesIn(served.pages);
    for (const line of lines) vandenberg[line] += 1;
    if (lines.size > 0) {
      either += 1;
      reasons.push("vandenberg_line");
    }

    try {
      const inputs = served.inputs;
      const record = inputs ? await source.prospect(slug) : null;
      if (!inputs) {
        noInputs += 1;
        reasons.push("not_gateable");
      } else if (!record) {
        noRecord += 1;
        reasons.push("not_gateable");
      } else {
        if (inputs.factsSha256 !== factsDigest(record.facts)) factsChanged += 1;
        if (inputs.proofSha256 !== proofDigest(record.proof)) proofChanged += 1;
        const media = source.stockMedia ? await source.stockMedia(slug) : undefined;
        const stored = ownerMapOf(inputs);
        let findings: readonly Finding[];
        let ok: boolean;
        if (Object.keys(stored).length > 0) {
          withOwnerPhotos += 1;
          const live = await liveOwnerMap(slug, stored, source.ownerTables());
          ownerPhotosNotLive += live.notLive;
          const gated = gateOwnerPhotos({
            inputs,
            pages: served.pages,
            record,
            map: live.map,
            rows: live.rows,
            ...(media ? { media } : {}),
          });
          findings = gated.qa.findings;
          ok = gated.passed;
        } else {
          const gated = gateServedBytes({
            inputs,
            pages: served.pages,
            facts: record.facts,
            ...(record.proof ? { proof: record.proof } : {}),
            ...(media ? { media } : {}),
          });
          findings = gated.qa.findings;
          ok = gated.passed;
        }
        if (ok) passed += 1;
        else {
          failed += 1;
          reasons.push("gate_failed");
          const seen = new Set<string>();
          for (const f of findings) {
            if (f.severity !== "blocker") continue;
            const label = ruleLabel(f.rule);
            const entry = (rules[label] ??= { findings: 0, versions: 0 });
            entry.findings += 1;
            if (!seen.has(label)) {
              seen.add(label);
              entry.versions += 1;
            }
          }
        }
      }
    } catch (err) {
      const k = errorClass(err);
      errored[k] = (errored[k] ?? 0) + 1;
      reasons.push("not_gateable");
    }
    if (reasons.length > 0) flagged.push({ id: served.ref, reasons });
  }

  return {
    backend: source.backend,
    tenants: slugs.length,
    scanned,
    passed,
    failed,
    notGateable: { noInputs, noRecord },
    errored,
    factsChanged,
    proofChanged,
    withOwnerPhotos,
    ownerPhotosNotLive,
    rules,
    vandenberg: { ...vandenberg, either },
    flagged,
  };
}

const sum = (r: Readonly<Record<string, number>>) => Object.values(r).reduce((a, b) => a + b, 0);

/** The report as printed lines. Counts and rule ids only. */
export function formatAuditReport(report: ServedGateAuditReport): string[] {
  const pad = (label: string, value: number | string) => `${label.padEnd(36)}${value}`;
  const out = [
    pad("backend", report.backend),
    pad("tenants listed", report.tenants),
    pad("ready versions scanned", report.scanned),
    pad("  passed", report.passed),
    pad("  failed", report.failed),
    pad("  not gateable, no stored inputs", report.notGateable.noInputs),
    pad("  not gateable, no prospect record", report.notGateable.noRecord),
    pad("  errored", sum(report.errored)),
    pad("facts changed since render", report.factsChanged),
    pad("proof changed since render", report.proofChanged),
    pad("versions with owner photos", report.withOwnerPhotos),
    pad("owner photos no longer live", report.ownerPhotosNotLive),
  ];
  const rules = Object.entries(report.rules).sort(([a, x], [b, y]) => y.versions - x.versions || y.findings - x.findings || a.localeCompare(b));
  out.push(`failing rule ids (blocker findings, versions): ${rules.length === 0 ? "none" : rules.length}`);
  for (const [rule, n] of rules) out.push(`  ${rule}  findings=${n.findings} versions=${n.versions}`);
  out.push("old vandenberg lines in served text (versions):");
  for (const line of VANDENBERG_LINES) out.push(pad(`  "${line}"`, report.vandenberg[line]));
  out.push(pad("  either", report.vandenberg.either));
  const errors = Object.entries(report.errored).sort(([a], [b]) => a.localeCompare(b));
  if (errors.length > 0) {
    out.push("errored by class:");
    for (const [k, n] of errors) out.push(`  ${k}  ${n}`);
  }
  return out;
}

/** True when anything needs Brendan's attention: a failure, a version the gate could not read, or an old line. */
export function auditClean(report: ServedGateAuditReport): boolean {
  return report.failed === 0 && report.notGateable.noInputs + report.notGateable.noRecord === 0 && sum(report.errored) === 0 && report.vandenberg.either === 0;
}

export interface AuditCliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface AuditCliDeps {
  readonly source?: (backend: DataBackend) => ServedGateAuditSource;
  readonly writeIds?: (path: string, body: string) => void;
  readonly exists?: (path: string) => boolean;
}

export const AUDIT_USAGE = "usage: DATA_BACKEND=files|postgres served-gate-audit [--ids-to=<path>]";

/**
 * Exit codes: 0 clean; 1 something flagged (see `auditClean`); 2 bad
 * arguments or the ids file exists; 3 refused: DATA_BACKEND unset or not a
 * backend, or the store could not be read at all.
 */
export async function runServedGateAuditCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  io: AuditCliIo,
  deps: AuditCliDeps = {},
): Promise<number> {
  const raw = env.DATA_BACKEND?.trim() ?? "";
  io.out(`served-gate-audit, read only. DATA_BACKEND read: ${raw === "" ? "(not set)" : raw === "files" || raw === "postgres" ? raw : "(not a backend)"}`);
  if (raw !== "files" && raw !== "postgres") {
    io.err("refused: set DATA_BACKEND to files or postgres; this audit never guesses which store is the truth.");
    return 3;
  }
  const backend: DataBackend = raw;

  let idsTo: string | null = null;
  for (const arg of argv) {
    if (arg.startsWith("--ids-to=") && arg.length > "--ids-to=".length) idsTo = arg.slice("--ids-to=".length);
    else {
      io.err(AUDIT_USAGE);
      return 2;
    }
  }
  const exists = deps.exists ?? existsSync;
  if (idsTo !== null && exists(idsTo)) {
    io.err("refused: the ids file already exists; name a new file.");
    return 2;
  }

  let report: ServedGateAuditReport;
  try {
    report = await runServedGateAudit((deps.source ?? auditSourceFor)(backend));
  } catch (err) {
    io.err(`refused: the store could not be read (${errorClass(err)}).`);
    return 3;
  }
  for (const line of formatAuditReport(report)) io.out(line);

  if (idsTo !== null) {
    const body = report.flagged.map((f) => `${f.id}\t${f.reasons.join(",")}\n`).join("");
    const write = deps.writeIds ?? ((path: string, text: string) => writeFileSync(path, text, { encoding: "utf8", flag: "wx", mode: 0o600 }));
    write(idsTo, body);
    io.out(`${"flagged version ids written".padEnd(36)}${report.flagged.length}`);
  } else {
    io.out(`${"flagged version ids".padEnd(36)}not written (pass --ids-to=<path>)`);
  }
  return auditClean(report) ? 0 : 1;
}
