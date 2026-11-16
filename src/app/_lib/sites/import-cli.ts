import type { Db } from "@/lib/providers/db/types";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { licensedTitlesInNameUnsupported } from "@/lib/industry/offers";
import { opsAccounts, type OpsAccounts } from "@/app/_lib/ops/accounts-db";
import * as files from "./files";
import * as postgres from "./postgres";
import { isReleasedArea, PRACTICE_AREA_AUDIT_ACTION, PRACTICE_AREA_RULE_LINES, verifiedSourceOf } from "./practice-area-sources";
import type { StoreRoots } from "./store";

/**
 * `scripts/import-prospect.ts`, the logic: the prospect writer for postgres
 * mode (ADR-0017, amendment 5). After the flip, nothing reads
 * `data/prospects/`; an operator who prepares a record there (by hand, or
 * `npm run discover` then CONFIRM-grade research) names its slug here and it
 * becomes a `tenants` row in `preview`.
 *
 *   npx tsx --env-file=.env.local scripts/import-prospect.ts [--no-proof] <slug> [<slug> ...]
 *
 * A record with no `proof.json` is refused unless `--no-proof` is passed,
 * with a warning on stderr either way. The consequence is not cosmetic: a
 * plan with a reviews section fails the QA gate under INV-22
 * (`reviews-no-proof-feed`), the failure is recorded, and the preview serves
 * 503 until an operator clears it (the cutover hit exactly this, journal
 * 2026-09-24). With the flag the operator has said they know; without it the
 * slug is not imported.
 *
 * Each record is read by the files backend's own `loadProspect` (so the same
 * zod parse and the same gbp_live refusal) and written by the postgres
 * backend's `saveProspect` (The North's org looked up by name, prospect-stage
 * columns only on an existing slug, `lead_id` never written). Slugs are named
 * one by one on purpose: ADR-0017 decision 6 says the file records are demo
 * data and the tables start empty, so this is not a bulk backfill.
 *
 * PRACTICE AREA (docs/03 ruling kk27, item 2): a record whose
 * `practiceArea` is released (accounting, bookkeeping, consulting) is
 * imported only with `--verified-source "<name>"`, one of the ruling's
 * sources (`./practice-area-sources.ts`): the operator checked the
 * business's own website or a public registry, never the owner's note. A
 * held area (law, insurance, financial advice) or none needs no source,
 * because holding is the safe direction. The line names the area and the
 * source. Setting a released area also needs `--operator "First Last"`, a
 * live ops operator, and writes one append-only ops_audit row
 * (`prospect.practice_area`: slug, field, value, source) BEFORE the record:
 * no operator, no audit backing, or a failed audit write, and the slug is
 * refused with nothing written (docs/03 ruling kk28, part 3).
 *
 * KK28-N1: a record whose `displayName` or `legalName` carries a licensed
 * title (CPA, enrolled agent, ...) with no `licenses` or `certifications`
 * entry naming it is refused, naming the title and asking for the licence
 * from the LARA lookup (MCL 339.723).
 *
 * Prints the slug and an outcome per line, never a fact value other than the
 * practice area (a closed enum, never copy). Exit codes: 0 all imported; 1
 * any slug had no record, was refused for missing proof or an unverified
 * area, or failed; 2 usage; 3 could not run.
 */

export interface ImportIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface ImportDeps {
  db: () => Db;
  roots: StoreRoots;
  /** The ops_audit backing and operator lookup. Defaults to `opsAccounts()`; null refuses a released area. */
  accounts?: () => OpsAccounts | null;
  /** The served version's pack, or null when nothing is served. Defaults to the database's served version. */
  servedPack?: (slug: string) => Promise<PackId | null>;
}

export { PRACTICE_AREA_AUDIT_ACTION };

const USAGE = [
  'usage: import-prospect [--no-proof] [--verified-source "<name>" --operator "First Last"] <slug> [<slug> ...]',
  ...PRACTICE_AREA_RULE_LINES,
  "A released area also needs --operator, a named ops operator; the area, the source and the operator are recorded in ops_audit before the record is written.",
].join("\n");
const NO_PROOF_FLAG = "--no-proof";
const SOURCE_FLAG = "--verified-source";
const OPERATOR_FLAG = "--operator";

export async function runImportCli(argv: readonly string[], io: ImportIo, deps: ImportDeps): Promise<number> {
  let allowNoProof = false;
  let sourceArg: string | undefined;
  let operatorArg: string | undefined;
  const slugs: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === NO_PROOF_FLAG) allowNoProof = true;
    else if (arg === SOURCE_FLAG && sourceArg === undefined && argv[i + 1] !== undefined) {
      sourceArg = argv[i + 1];
      i += 1;
    } else if (arg.startsWith(`${SOURCE_FLAG}=`) && sourceArg === undefined) sourceArg = arg.slice(SOURCE_FLAG.length + 1);
    else if (arg === OPERATOR_FLAG && operatorArg === undefined && argv[i + 1] !== undefined) {
      operatorArg = argv[i + 1];
      i += 1;
    }
    else if (arg.startsWith("-")) {
      io.err(USAGE);
      return 2;
    } else slugs.push(arg);
  }
  const source = sourceArg === undefined ? null : verifiedSourceOf(sourceArg);
  if (slugs.length === 0 || (sourceArg !== undefined && source === null) || (operatorArg !== undefined && operatorArg.trim() === "")) {
    io.err(USAGE);
    return 2;
  }

  let db: Db;
  try {
    db = deps.db();
  } catch (err) {
    io.err(`could not run   ${nameOf(err)}`);
    return 3;
  }

  let failures = 0;
  for (const slug of slugs) {
    let record;
    try {
      record = files.loadProspect(slug, deps.roots);
    } catch (err) {
      io.out(`unreadable      ${slug}  ${nameOf(err)}`);
      failures += 1;
      continue;
    }
    if (!record) {
      io.out(`no record       ${slug}  (no facts.json)`);
      failures += 1;
      continue;
    }
    // KK28-N1: a licensed title in the name needs the licence on the record.
    const titles = licensedTitlesInNameUnsupported(record.facts);
    if (titles.length > 0) {
      const named = [...new Set(titles.map((t) => (t.title === "cpa" ? "CPA" : t.title)))].join(", ");
      io.out(`refused         ${slug}  (the name carries the licensed title ${named} with no matching licence; add the licence from the LARA lookup to licenses, then import; MCL 339.723)`);
      failures += 1;
      continue;
    }
    if (record.proof === undefined) {
      warnNoProof(io, slug);
      if (!allowNoProof) {
        io.out(`refused         ${slug}  (no proof.json; pass ${NO_PROOF_FLAG} to import anyway)`);
        failures += 1;
        continue;
      }
    }
    const area = record.facts.practiceArea;
    if (isReleasedArea(area) && source === null) {
      io.out(`refused         ${slug}  (practice area ${area} is released only with ${SOURCE_FLAG}; see docs/11)`);
      failures += 1;
      continue;
    }
    let areaNote = area === undefined ? "" : `  practice area ${area} (held)`;
    if (isReleasedArea(area) && source !== null) {
      // Ruling kk28 part 3: the audit row first, naming a live operator; any miss refuses with nothing written.
      const audited = await auditArea(slug, area!, source, operatorArg, deps);
      if (!audited.ok) {
        io.out(`refused         ${slug}  (practice area ${area}: ${audited.why}; nothing was written)`);
        failures += 1;
        continue;
      }
      areaNote = `  practice area ${area}, verified against ${source}, by ${audited.operator}`;
    }
    if (area !== undefined) await warnAreaOffPack(slug, db, deps, io);
    // Issue #221: the pack rides along from the record (`vertical.json`, else a recorded `plan.json`).
    // A facts file names no trade, so a missing pack is not refused here, but it is never silent.
    const recordedPack = record.vertical ?? files.loadProspectVertical(slug, deps.roots);
    const pack = recordedPack !== null && isPackId(recordedPack) ? recordedPack : undefined;
    try {
      const existing = await db.tenants.getBySlug(slug);
      const existed = existing !== null;
      if (!pack && !existing?.vertical) warnNoPack(io, slug);
      await postgres.saveProspect(db, pack ? { ...record, vertical: pack } : record);
      io.out(`${existed ? "updated " : "imported"}        ${slug}${areaNote}`);
    } catch (err) {
      io.out(`failed          ${slug}  ${nameOf(err)}`);
      failures += 1;
    }
  }
  return failures > 0 ? 1 : 0;
}

async function auditArea(
  slug: string,
  area: string,
  source: string,
  operatorArg: string | undefined,
  deps: ImportDeps,
): Promise<{ ok: true; operator: string } | { ok: false; why: string }> {
  if (operatorArg === undefined) return { ok: false, why: `a released area needs ${OPERATOR_FLAG} "First Last"` };
  let accounts: OpsAccounts | null;
  try {
    accounts = (deps.accounts ?? opsAccounts)();
  } catch {
    accounts = null;
  }
  if (!accounts) return { ok: false, why: "no ops_audit backing to record it in" };
  try {
    const op = await accounts.findOperatorByDisplayName(operatorArg);
    if (!op || op.disabledAt !== null) return { ok: false, why: `${OPERATOR_FLAG} names no live ops operator` };
    await accounts.appendAudit({
      operatorId: op.id,
      action: PRACTICE_AREA_AUDIT_ACTION,
      target: slug,
      detail: { field: "practiceArea", value: area, source, operator: op.displayName },
    });
    return { ok: true, operator: op.displayName };
  } catch (err) {
    return { ok: false, why: `the ops_audit write failed (${nameOf(err)})` };
  }
}

/**
 * Compliance kk31, recommended: an area on a record whose served site is not
 * professional_b2b routes nothing, but the owner still sees it on the confirm
 * step. A warning, not a refusal. Nothing served, or a read that fails, says
 * nothing.
 */
async function warnAreaOffPack(slug: string, db: Db, deps: ImportDeps, io: ImportIo): Promise<void> {
  let pack: PackId | null;
  try {
    pack = await (deps.servedPack ?? (async (s: string) => (await postgres.readServedSite(db, s))?.inputs?.plan.pack ?? null))(slug);
  } catch {
    return;
  }
  if (pack === null || pack === "professional_b2b") return;
  io.err(`WARNING: ${slug} carries a practice area, but its served site is the ${pack} pack.`);
  io.err("  The area routes only professional_b2b sales; the owner will still see it on the confirm step and be asked to confirm it.");
}

/** Issue #221: a tenant with no pack is refused a photo link (`no_pack`). */
function warnNoPack(io: ImportIo, slug: string): void {
  io.err(`WARNING: ${slug} records no industry pack (no vertical.json or plan.json).`);
  io.err("  A photo link will be refused (no_pack) until an operator sets the pack on its /ops page.");
}

/** Loud on purpose: the cutover's preview detour was this, silently. */
function warnNoProof(io: ImportIo, slug: string): void {
  io.err(`WARNING: ${slug} has no proof.json.`);
  io.err("  Any reviews section on this prospect's site will fail the QA gate under INV-22");
  io.err("  (reviews-no-proof-feed), and the preview will serve 503 until an operator clears the failure.");
}

function isPackId(value: string): value is PackId {
  return (PACK_IDS as readonly string[]).includes(value);
}

/** Name and kind only: a message could quote a fact value. */
function nameOf(err: unknown): string {
  if (!(err instanceof Error)) return "UnknownError";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" ? `${err.name} (${kind})` : err.name;
}
