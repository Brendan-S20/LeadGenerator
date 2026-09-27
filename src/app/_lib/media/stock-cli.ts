import type { StockProvider } from "@/lib/providers/stock";
import { PACK_IDS } from "@/lib/industry/packs";
import {
  STOCK_FETCH_DEFAULT_COUNT,
  STOCK_FETCH_MAX_COUNT,
  StockReviewError,
  approveStockPhotos,
  fetchStockCandidates,
  isPackId,
  operatorName,
  rejectStockPhotos,
  withdrawStockPhotos,
  type ReviewResult,
} from "./stock-store";
import { StockRecordError } from "./stock-record";
import type { StockBytesHygiene } from "@/lib/providers/storage/types";
import { StockStorageNotWiredError, type StockBytesStore, type StockTables } from "./stock-tables";

/**
 * `scripts/stock.ts`, the logic. ADR-0020 decision 3, INV-29 bounds 3 and 7,
 * conditions S4 and P3.
 *
 *   npm run stock -- fetch <pack> <subject-id> [--count N] [--page N]
 *   npm run stock -- approve <id>... --operator "First Last" --attest
 *   npm run stock -- reject <id>... --operator "First Last"
 *   npm run stock -- withdraw <id>... --operator "First Last"
 *
 * fetch searches Pexels for the subject's allowlisted query and stores new
 * candidates as pending; review them at /ops/stock. approve is the named
 * operator act: without `--operator` and `--attest` it refuses and prints the
 * attestation it would record. withdraw lists every tenant using the photo.
 *
 * Output: counts, library ids the operator typed, and for withdraw the tenant
 * slugs a re-dress must reach, plus the Pexels provider link its Guidelines
 * ask for on every search. Never a key, never a photo or search URL, never a
 * response body. Errors print their name and kind only.
 *
 * Keyless: fetch refuses by name without PEXELS_API_KEY; approve and withdraw
 * need only the database. Reject needs the database, and the stock bucket to
 * delete the rejected bytes; without the bucket the reject still lands and the
 * bytes are reported kept. Re-running a reject on a rejected row retries only
 * the delete.
 *
 * Exit codes: 0 done; 1 some ids or candidates were refused or failed; 2
 * usage; 3 could not run (configuration, network, key).
 */

export interface StockCliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface StockCliDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tables: () => StockTables;
  /**
   * Throws when the store is not wired (the join point); fetch refuses before
   * any search. Reject builds it only after its status writes, so a store that
   * cannot be built leaves the reject standing and reports the bytes kept.
   */
  readonly bytes: () => StockBytesStore & Pick<StockBytesHygiene, "removeRejected">;
  /** The live Pexels adapter. Called only after the key check. */
  readonly provider: () => StockProvider;
  readonly tenantsUsing: (tables: StockTables, stockPhotoId: string) => Promise<readonly string[]>;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export const PEXELS_KEY_ENV = "PEXELS_API_KEY";

export const STOCK_USAGE = [
  "usage:",
  "  stock fetch <pack> <subject-id> [--count N] [--page N]",
  '  stock approve <id>... --operator "First Last" --attest',
  '  stock reject <id>... --operator "First Last"',
  '  stock withdraw <id>... --operator "First Last"',
  `packs: ${PACK_IDS.join(", ")}`,
].join("\n");

export class PexelsKeyMissingError extends Error {
  override name = "PexelsKeyMissing";
  constructor() {
    super(`${PEXELS_KEY_ENV} is not set. fetch searches Pexels and needs it; approve, reject and withdraw work without it.`);
  }
}

interface Parsed {
  readonly positional: string[];
  readonly flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(["--operator", "--count", "--page"]);
const BARE_FLAGS = new Set(["--attest"]);

function parse(argv: readonly string[]): Parsed | string {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
      flags.set(arg, value);
      i += 1;
    } else if (BARE_FLAGS.has(arg)) {
      flags.set(arg, true);
    } else if (arg.startsWith("--")) {
      return `unknown option ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function describe(error: unknown): string {
  if (error instanceof StockRecordError) return `${error.name} ${error.refusal}: ${error.message}`;
  // Fixed text written in this tree, never anything from a provider or the database.
  if (
    error instanceof StockReviewError ||
    error instanceof PexelsKeyMissingError ||
    error instanceof StockStorageNotWiredError
  ) {
    return `${error.name}: ${error.message}`;
  }
  if (error instanceof Error) {
    const kind = (error as { kind?: unknown }).kind;
    return typeof kind === "string" ? `${error.name} ${kind}` : error.name;
  }
  return "UnknownError";
}

function positiveInt(raw: string | true | undefined, fallback: number, max: number): number | null {
  if (raw === undefined) return fallback;
  if (raw === true || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : null;
}

function report(io: StockCliIo, verb: string, results: readonly ReviewResult[]): number {
  const done = results.filter((r) => r.outcome === "done").length;
  io.out(`stock ${verb}`);
  io.out(`  ids            ${results.length}`);
  io.out(`  ${verb.padEnd(15)}${done}`);
  io.out(`  refused        ${results.length - done}`);
  for (const r of results) {
    if (r.outcome !== "done") io.out(`  ${r.outcome.padEnd(14)} ${r.id} (${r.detail})`);
  }
  return done === results.length ? 0 : 1;
}

/**
 * The reject's byte lines, after `report`. A reject that landed with its bytes
 * kept exits 1: the row is rejected and never placed, and the re-run that
 * deletes the bytes is named. A re-run on an already rejected row is counted
 * refused by `report` (nothing is recorded on the row) and succeeds here when
 * the bytes are gone, so it exits 0.
 */
function reportRejectBytes(io: StockCliIo, results: readonly ReviewResult[], code: number): number {
  let kept = 0;
  let retried = 0;
  for (const r of results) {
    if (!r.bytes) continue;
    if (r.outcome !== "done") retried += 1;
    if ("removed" in r.bytes) io.out(`  bytes removed  ${r.id} (${r.bytes.removed} object${r.bytes.removed === 1 ? "" : "s"})`);
    else {
      kept += 1;
      io.out(`  bytes KEPT     ${r.id} (${r.bytes.failed})`);
    }
  }
  if (kept > 0) {
    io.out("  The reject stands and the photo can never be placed. Its stored bytes are still in the bucket:");
    io.out('  run the same reject again (npm run stock -- reject <id> --operator "First Last") to delete them.');
    return 1;
  }
  const others = results.filter((r) => r.outcome !== "done" && !r.bytes).length;
  return retried > 0 && others === 0 ? 0 : code;
}

export async function runStockCli(argv: readonly string[], io: StockCliIo, deps: StockCliDeps): Promise<number> {
  const [verb, ...rest] = argv;
  const parsed = parse(rest);
  if (typeof parsed === "string" || !verb) {
    io.err(typeof parsed === "string" ? `${parsed}\n${STOCK_USAGE}` : STOCK_USAGE);
    return 2;
  }
  const { positional, flags } = parsed;

  if (verb === "fetch") return runFetch(positional, flags, io, deps);
  if (verb !== "approve" && verb !== "reject" && verb !== "withdraw") {
    io.err(`unknown command ${verb}\n${STOCK_USAGE}`);
    return 2;
  }
  if (positional.length === 0) {
    io.err(`${verb} needs at least one library id (see /ops/stock)\n${STOCK_USAGE}`);
    return 2;
  }
  if (flags.has("--count") || flags.has("--page") || (verb !== "approve" && flags.has("--attest"))) {
    io.err(`${verb} takes only --operator${verb === "approve" ? " and --attest" : ""}\n${STOCK_USAGE}`);
    return 2;
  }

  let operator: string;
  try {
    operator = operatorName(flags.get("--operator") === true ? undefined : (flags.get("--operator") as string | undefined));
  } catch (error) {
    io.err(describe(error));
    return 2;
  }

  if (verb === "approve" && flags.get("--attest") !== true) {
    io.err("NOT APPROVED: approval records the INV-29 bound 3 attestation, and needs --attest to affirm it.");
    io.err("Open each photo on its Pexels page at full size (links at /ops/stock). By approving you attest, for every");
    io.err("trade in the photo's pack, that it shows no identifiable person at any size; no visible trademark, logo,");
    io.err("brand or lettering, on vehicles included; no identifiable building, home or storefront; no finished result");
    io.err("of the trade; nothing that could pass for a before or an after; and no work of art. The exact text,");
    io.err("naming you, the pack and its trades, is recorded on each row.");
    return 2;
  }

  let tables: StockTables;
  try {
    tables = deps.tables();
  } catch (error) {
    io.err(`could not run    ${describe(error)}`);
    return 3;
  }

  const now = deps.now ?? (() => new Date());
  try {
    if (verb === "approve") {
      return report(io, "approved", await approveStockPhotos(positional, { operator, attest: true }, { tables, now }));
    }
    if (verb === "reject") {
      // Built on first use, after the status write: a store that cannot be
      // built fails only the byte removal, which the reject reports.
      const bytes: Pick<StockBytesHygiene, "removeRejected"> = { removeRejected: (args) => deps.bytes().removeRejected(args) };
      const results = await rejectStockPhotos(positional, { operator }, { tables, now, bytes });
      return reportRejectBytes(io, results, report(io, "rejected", results));
    }
    const results = await withdrawStockPhotos(positional, { operator }, {
      tables,
      now,
      tenantsUsing: (id) => deps.tenantsUsing(tables, id),
    });
    const code = report(io, "withdrawn", results);
    const tenants = new Set<string>();
    for (const r of results) if (r.outcome === "done") for (const t of r.tenants ?? []) tenants.add(t);
    io.out(`  tenants using  ${tenants.size}`);
    for (const slug of [...tenants].sort()) io.out(`    ${slug}`);
    if (tenants.size > 0) {
      io.out("  Each tenant above needs a re-dress to drop the photo, and an email saying which photo came down and why (INV-29 P3).");
    }
    return code;
  } catch (error) {
    io.err(`could not run    ${describe(error)}`);
    return 3;
  }
}

async function runFetch(positional: readonly string[], flags: Map<string, string | true>, io: StockCliIo, deps: StockCliDeps): Promise<number> {
  if (positional.length !== 2 || flags.has("--operator") || flags.has("--attest")) {
    io.err(`fetch takes a pack and a subject id\n${STOCK_USAGE}`);
    return 2;
  }
  const [pack, subjectId] = positional as [string, string];
  if (!isPackId(pack)) {
    io.err(`unknown pack\n${STOCK_USAGE}`);
    return 2;
  }
  const count = positiveInt(flags.get("--count"), STOCK_FETCH_DEFAULT_COUNT, STOCK_FETCH_MAX_COUNT);
  const page = positiveInt(flags.get("--page"), 1, 100);
  if (count === null || page === null) {
    io.err(`--count is 1 to ${STOCK_FETCH_MAX_COUNT}, --page is 1 to 100\n${STOCK_USAGE}`);
    return 2;
  }

  // Keyless refusal first, by name, before anything else is touched.
  if ((deps.env[PEXELS_KEY_ENV] ?? "").trim() === "") {
    io.err(`refused   ${describe(new PexelsKeyMissingError())}`);
    return 3;
  }

  let tables: StockTables;
  let bytes: StockBytesStore;
  let provider: StockProvider;
  try {
    tables = deps.tables();
    bytes = deps.bytes();
    provider = deps.provider();
  } catch (error) {
    io.err(`could not run    ${describe(error)}`);
    return 3;
  }

  try {
    const outcome = await fetchStockCandidates(
      { pack, subjectId, count, page },
      { tables, bytes, provider, env: deps.env, ...(deps.newId ? { newId: deps.newId } : {}) },
    );
    io.out(`stock fetch ${pack} ${subjectId}`);
    io.out(`  returned       ${outcome.returned}`);
    io.out(`  below floor    ${outcome.belowFloor}`);
    io.out(`  already there  ${outcome.alreadyOnFile}`);
    io.out(`  stored pending ${outcome.stored}`);
    io.out(`  failed         ${outcome.failed}`);
    for (const kind of [...new Set(outcome.failureKinds)].sort()) io.out(`    ${kind}`);
    if (outcome.rateLimit) {
      io.out(`  rate remaining ${outcome.rateLimit.remaining}${outcome.rateLimit.low ? " (LOW)" : ""}`);
    }
    if (outcome.providerLink) io.out(`  ${outcome.providerLink.label}: ${outcome.providerLink.url}`);
    io.out("  Review at /ops/stock, then approve or reject by library id.");
    return outcome.failed > 0 ? 1 : 0;
  } catch (error) {
    io.err(`could not run    ${describe(error)}`);
    return error instanceof StockRecordError ? 2 : 3;
  }
}
