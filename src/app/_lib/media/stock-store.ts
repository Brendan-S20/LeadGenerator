import { randomUUID } from "node:crypto";
import { isStockError, type StockAttributionLink, type StockProvider, type StockRateLimit } from "@/lib/providers/stock";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { isAllowlistedStockQuery } from "@/lib/industry/stock-subjects";
import {
  StockRecordError,
  allowlistedSubject,
  libraryInsertFrom,
  meetsStockFloors,
  persistableProvider,
  provenanceProblems,
  stockAttestation,
  tenantMediaFrom,
} from "./stock-record";
import type { StockBytesHygiene } from "@/lib/providers/storage/types";
import type { StockBytesStore, StockMediaRow, StockPhotoRow, StockTables, StockWithdrawal } from "./stock-tables";

/**
 * The stock library's operations. ADR-0020 decision 3, INV-29 bounds 3 and 7,
 * conditions S3, S4 and P3.
 *
 *   fetch     search one allowlisted subject for one pack and store the top
 *             candidates as pending, bytes first, row last;
 *   approve   the named operator act: the bound 3 attestation plus who and
 *             when, recorded on the row; pending only;
 *   reject    pending to rejected, with who and when, then the rejected
 *             row's stored bytes deleted (ADR-0021's hygiene track); a failed
 *             delete never undoes the reject;
 *   withdraw  approved to withdrawn, then every tenant row copied from it moves
 *             to withdrawn, and the tenants using it are listed (P3's seed);
 *   place     an approved library row to one tenant's `media` row (DRESS
 *             calls this in wave 2b; it never searches and never approves).
 *
 * There is no path from fetch to approved. `insertPending` has no status
 * field, 0011's trigger refuses a non-pending insert, and `approve` refuses
 * without the operator's name and an explicit attestation (S4).
 */

export const STOCK_FETCH_DEFAULT_COUNT = 5;
export const STOCK_FETCH_MAX_COUNT = 15;
/** Asked per page so a few under-floor results still leave enough to store. */
export const STOCK_FETCH_PER_PAGE = 30;

export function isPackId(value: string): value is PackId {
  return (PACK_IDS as readonly string[]).includes(value);
}

// ------------------------------------------------------------- operator

/** Names that are not a person. Approval is a named operator act (bound 7). */
const NOT_A_NAME = new Set(["auto", "automatic", "bot", "cli", "pipeline", "script", "system", "operator", "unknown", "test"]);

export class StockReviewError extends Error {
  override name = "StockReviewError";
}

/** The operator's name as recorded, or a refusal. 2 to 80 characters, a letter, no control characters. */
export function operatorName(raw: string | undefined): string {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name) || /[\p{Cc}]/u.test(name)) {
    throw new StockReviewError("An operator name is required: --operator \"First Last\" (2 to 80 characters).");
  }
  if (NOT_A_NAME.has(name.toLowerCase())) {
    throw new StockReviewError(`"${name}" is not a person's name. Approval is a named operator act (INV-29 bound 7).`);
  }
  return name;
}

// ---------------------------------------------------------------- fetch

export interface FetchDeps {
  readonly tables: StockTables;
  readonly provider: StockProvider;
  readonly bytes: StockBytesStore;
  readonly newId?: () => string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface FetchOutcome {
  readonly returned: number;
  readonly belowFloor: number;
  readonly alreadyOnFile: number;
  readonly stored: number;
  readonly failed: number;
  /** Error names and kinds only, never a message body or a URL. */
  readonly failureKinds: readonly string[];
  readonly rateLimit: StockRateLimit | null;
  readonly providerLink: StockAttributionLink | null;
}

function failureKind(error: unknown): string {
  if (isStockError(error)) return `${error.name}:${error.kind}`;
  if (error instanceof StockRecordError) return `${error.name}:${error.refusal}`;
  return error instanceof Error ? error.name : "UnknownError";
}

/**
 * Searches the subject's allowlisted query, verbatim, and stores up to
 * `count` new candidates as pending. The query is asserted against
 * `isAllowlistedStockQuery` before the search: nothing interpolated,
 * model-written or copied from another pack reaches the provider.
 */
export async function fetchStockCandidates(
  args: { readonly pack: PackId; readonly subjectId: string; readonly count?: number; readonly page?: number },
  deps: FetchDeps,
): Promise<FetchOutcome> {
  const subject = allowlistedSubject(args.pack, args.subjectId);
  if (!isAllowlistedStockQuery(args.pack, subject.query)) {
    throw new StockRecordError("subject_not_allowlisted", "Refused before search: the query is not on the pack's allowlist.");
  }
  const count = Math.min(Math.max(Math.trunc(args.count ?? STOCK_FETCH_DEFAULT_COUNT), 1), STOCK_FETCH_MAX_COUNT);
  const newId = deps.newId ?? randomUUID;

  const page = await deps.provider.searchPage({
    subject: subject.query,
    orientation: subject.orientation,
    page: args.page ?? 1,
    perPage: STOCK_FETCH_PER_PAGE,
  });

  let belowFloor = 0;
  let alreadyOnFile = 0;
  let stored = 0;
  let failed = 0;
  const failureKinds: string[] = [];

  for (const candidate of page.candidates) {
    if (stored >= count) break;
    try {
      const provider = persistableProvider(candidate.provider, deps.env);
      if (provider === "pexels" && !meetsStockFloors(candidate.width, candidate.height)) {
        belowFloor += 1;
        continue;
      }
      const existing = await deps.tables.stockPhotos.findByProviderPhoto(provider, candidate.providerPhotoId, args.pack);
      if (existing) {
        alreadyOnFile += 1;
        continue;
      }
      const result = await deps.provider.fetchForStorage(candidate);
      const row = libraryInsertFrom(result, { id: newId(), pack: args.pack, subjectId: subject.id, ...(deps.env ? { env: deps.env } : {}) });
      // Bytes first, row last: a row is the claim that reviewed bytes exist.
      await deps.bytes.put({
        storagePath: row.storagePath,
        bytes: result.bytes,
        contentType: row.contentType,
        credit: { photographerName: row.photographerName, pageUrl: row.providerPageUrl },
      });
      const { inserted } = await deps.tables.stockPhotos.insertPending(row);
      if (inserted) stored += 1;
      else alreadyOnFile += 1;
    } catch (error) {
      if (error instanceof StockRecordError && error.refusal === "below_floor") {
        belowFloor += 1;
        continue;
      }
      failed += 1;
      failureKinds.push(failureKind(error));
    }
  }

  return {
    returned: page.candidates.length,
    belowFloor,
    alreadyOnFile,
    stored,
    failed,
    failureKinds,
    rateLimit: page.rateLimit,
    providerLink: page.providerLink,
  };
}

// --------------------------------------------------------------- review

/**
 * What became of a rejected photo's stored bytes. `removed` is the count
 * Storage reports deleted (0 on a re-run); `failed` is the error's class and
 * kind, never its message (ADR-0024 decision 2). The reject itself has landed
 * either way: rejected is terminal, and a rejected row is never placed, so
 * bytes left behind are storage cost, never a served photo.
 */
export type RejectBytesOutcome = { readonly removed: number } | { readonly failed: string };

export type ReviewResult =
  | { readonly id: string; readonly outcome: "done"; readonly tenants?: readonly string[]; readonly bytes?: RejectBytesOutcome }
  | {
      readonly id: string;
      readonly outcome: "not_found" | "wrong_status" | "refused";
      readonly detail: string;
      /** Set only when a reject found the row already rejected and retried the byte removal. */
      readonly bytes?: RejectBytesOutcome;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function loadForReview(tables: StockTables, id: string, want: StockPhotoRow["status"]): Promise<StockPhotoRow | ReviewResult> {
  if (!UUID.test(id)) return { id, outcome: "not_found", detail: "not a library id" };
  const photo = await tables.stockPhotos.getById(id);
  if (!photo) return { id, outcome: "not_found", detail: "no such library row" };
  if (photo.status !== want) return { id, outcome: "wrong_status", detail: `is ${photo.status}, needs ${want}` };
  return photo;
}

const isResult = (value: StockPhotoRow | ReviewResult): value is ReviewResult => "outcome" in value;

export interface ReviewDeps {
  readonly tables: StockTables;
  readonly now?: () => Date;
}

/**
 * Approves pending rows. `attest` must be the literal `true` the CLI sets
 * only for `--attest`; the attestation text recorded is `stockAttestation`
 * for the row's pack, naming the operator. The subject must still be on the
 * pack's allowlist and the row's alt must still be its template.
 */
export async function approveStockPhotos(
  ids: readonly string[],
  review: { readonly operator: string; readonly attest: true },
  deps: ReviewDeps,
): Promise<ReviewResult[]> {
  if (review.attest !== true) throw new StockReviewError("Approval requires the bound 3 attestation (--attest).");
  const operator = operatorName(review.operator);
  const now = deps.now ?? (() => new Date());
  const out: ReviewResult[] = [];
  for (const id of ids) {
    const loaded = await loadForReview(deps.tables, id, "pending");
    if (isResult(loaded)) {
      out.push(loaded);
      continue;
    }
    const photo = loaded;
    if (!isPackId(photo.pack)) {
      out.push({ id, outcome: "refused", detail: "pack is not a shipped pack" });
      continue;
    }
    let alt: string;
    try {
      alt = allowlistedSubject(photo.pack, photo.subjectId).alt;
    } catch {
      out.push({ id, outcome: "refused", detail: "subject is no longer on the allowlist" });
      continue;
    }
    if (alt !== photo.altText) {
      out.push({ id, outcome: "refused", detail: "alt text no longer matches the subject template" });
      continue;
    }
    if (provenanceProblems(photo).length > 0) {
      out.push({ id, outcome: "refused", detail: "provenance incomplete" });
      continue;
    }
    await deps.tables.stockPhotos.approve(id, {
      reviewedBy: operator,
      reviewedAt: now().toISOString(),
      attestation: stockAttestation(photo.pack, operator, photo.altText),
    });
    out.push({ id, outcome: "done" });
  }
  return out;
}

/**
 * Reject's own dependencies: the review tables plus the one delete it needs.
 * Approve and withdraw never receive a delete (the capability split in
 * `src/lib/providers/storage/types.ts`, `StockBytesHygiene`).
 */
export interface RejectDeps extends ReviewDeps {
  readonly bytes: Pick<StockBytesHygiene, "removeRejected">;
}

const KIND_LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** An error's class name plus its `kind` when it has one, never its message (ADR-0024 decision 2). */
function bytesFailureKind(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  const name = KIND_LABEL.test(err.name) ? err.name : "Error";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" && KIND_LABEL.test(kind) ? `${name}.${kind}` : name;
}

async function removeRejectedBytes(id: string, deps: RejectDeps): Promise<RejectBytesOutcome> {
  try {
    const { removed } = await deps.bytes.removeRejected({ stockPhotoId: id, library: deps.tables.stockPhotos });
    return { removed };
  } catch (err) {
    return { failed: bytesFailureKind(err) };
  }
}

/**
 * Rejects pending rows, then deletes each rejected row's stored bytes. The
 * status write comes first and stands on its own: a delete that fails (or a
 * bytes store that cannot be built) is reported as `bytes.failed` on a `done`
 * result, never thrown, so the reject is never undone or hidden. The store
 * re-reads the row and deletes only a `rejected` one.
 *
 * A row that is ALREADY rejected is where a failed delete is finished: the
 * reject is not repeated (`wrong_status`, nothing recorded on the row), and
 * the byte removal is retried and reported on the same result. Absent objects
 * are not an error, so the retry is safe to run any number of times.
 */
export async function rejectStockPhotos(ids: readonly string[], review: { readonly operator: string }, deps: RejectDeps): Promise<ReviewResult[]> {
  const operator = operatorName(review.operator);
  const now = deps.now ?? (() => new Date());
  const out: ReviewResult[] = [];
  for (const id of ids) {
    const loaded = await loadForReview(deps.tables, id, "pending");
    if (isResult(loaded)) {
      if (loaded.outcome === "wrong_status" && (await deps.tables.stockPhotos.getById(id))?.status === "rejected") {
        out.push({ ...loaded, bytes: await removeRejectedBytes(id, deps) });
      } else {
        out.push(loaded);
      }
      continue;
    }
    await deps.tables.stockPhotos.reject(id, { reviewedBy: operator, reviewedAt: now().toISOString() });
    out.push({ id, outcome: "done", bytes: await removeRejectedBytes(id, deps) });
  }
  return out;
}

export interface WithdrawDeps extends ReviewDeps {
  /** The tenants using a library photo, through the ops fence (`_lib/ops/stock.ts`). */
  readonly tenantsUsing: (stockPhotoId: string) => Promise<readonly string[]>;
}

/**
 * Withdraws approved rows: the library row first (so no new placement can
 * pick it), then every tenant row copied from it, then the list of tenants
 * whose sites a re-dress must drop it from (P3). Served pages are immutable
 * per version; the re-dress is what takes it off a site, never this.
 */
export async function withdrawStockPhotos(
  ids: readonly string[],
  review: { readonly operator: string; readonly reason?: string },
  deps: WithdrawDeps,
): Promise<ReviewResult[]> {
  const operator = operatorName(review.operator);
  const now = deps.now ?? (() => new Date());
  const out: ReviewResult[] = [];
  for (const id of ids) {
    const loaded = await loadForReview(deps.tables, id, "approved");
    if (isResult(loaded)) {
      out.push(loaded);
      continue;
    }
    // INV-29 P3 ruling SR1: the reason code rides with the withdrawal to the
    // library row. JOIN POINT (integrations-engineer): `StockWithdrawal`
    // gains `reason` and the adapters write it to 0020's `withdraw_reason`;
    // until then the adapters build their columns by name and ignore it, and
    // the takedown's ops_audit row is where the code is recorded.
    const withdrawal: StockWithdrawal & { readonly reason?: string } = {
      withdrawnBy: operator,
      withdrawnAt: now().toISOString(),
      ...(review.reason !== undefined ? { reason: review.reason } : {}),
    };
    await deps.tables.stockPhotos.withdraw(id, withdrawal);
    await deps.tables.stockMedia.markWithdrawn(id);
    const tenants = await deps.tenantsUsing(id);
    out.push({ id, outcome: "done", tenants });
  }
  return out;
}

// ---------------------------------------------------------------- place

/**
 * One tenant's `media` row for an approved library photo, the record copied
 * whole. Idempotent per tenant and photo. DRESS (wave 2b) decides which
 * photo; this only records it, and refuses anything not approved.
 */
export async function placeStockPhoto(
  slug: string,
  stockPhotoId: string,
  deps: { readonly tables: StockTables; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<{ inserted: boolean; media: StockMediaRow }> {
  const photo = await deps.tables.stockPhotos.getById(stockPhotoId);
  if (!photo) throw new StockRecordError("not_approved", `Stock library row ${stockPhotoId} does not exist.`);
  const input = tenantMediaFrom(photo, deps.env);
  return deps.tables.stockMedia.insertFromLibrary(slug, input);
}
