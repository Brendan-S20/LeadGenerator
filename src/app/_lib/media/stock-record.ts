import { isStockProvenance, pexelsCredit, type StockFetchResult } from "@/lib/providers/stock";
import { PACKS, type PackId } from "@/lib/industry/packs";
import { isAllowlistedStockQuery, stockSubject, type StockSubject } from "@/lib/industry/stock-subjects";
import {
  STOCK_MEDIA_SLOT,
  type StockLibraryProvider,
  type StockMediaInsert,
  type StockPhotoInsert,
  type StockPhotoRow,
} from "./stock-tables";

/**
 * Provenance to rows. INV-29 ("What media.license records"), ADR-0020
 * decisions 1, 3 and 4, migration 0011.
 *
 * Two mappings and nothing else:
 *   - `libraryInsertFrom`: an adapter fetch result (the minted provenance
 *     record, the bytes' facts) plus the pack and allowlisted subject, to a
 *     pending `stock_photos` row;
 *   - `tenantMediaFrom`: an approved library row to the tenant `media` row
 *     that copies it whole, review fields included, consent null.
 *
 * Every rule 0011 enforces is checked here first with a named refusal, so a
 * refusal reads as a sentence at the CLI rather than as a constraint name. The
 * database stays the proof (S3); this is the courtesy.
 *
 * Provider gate. Only `pexels` is persisted. `fake` passes only under test
 * (vitest), for the in-memory tables: Postgres refuses it by construction,
 * scratch included, and keyless dev renders no stock (ADR-0020 decision 4).
 * `unsplash` and `pixabay` are refused always (INV-29: refused and deferred).
 */

export const PEXELS_TERMS_URL_PINNED = "https://www.pexels.com/terms-of-service/";
export const PEXELS_PAGE_PREFIX = "https://www.pexels.com/";
export const PEXELS_IMAGE_PREFIX = "https://images.pexels.com/";
export const PEXELS_LICENSE_NAMES: readonly string[] = ["Pexels License", "CC0 1.0"];

/** ADR-0020 decision 1 floors for a source. */
export const STOCK_MIN_WIDTH = 2400;
export const STOCK_MIN_RATIO = 1.3;
export const STOCK_MAX_RATIO = 2.0;

export const STOCK_BUCKET = "stock-photos";

export type StockRecordRefusal =
  | "provider_refused"
  | "fake_outside_tests"
  | "not_minted"
  | "subject_not_allowlisted"
  | "below_floor"
  | "field_invalid"
  | "not_approved";

export class StockRecordError extends Error {
  override name = "StockRecordError";
  readonly refusal: StockRecordRefusal;
  constructor(refusal: StockRecordRefusal, message: string) {
    super(message);
    this.refusal = refusal;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * True only inside a test run. Vitest sets VITEST and NODE_ENV=test; neither
 * is set by `next start`, `next build` or `tsx scripts/...`.
 */
export function fakeStockAllowed(env: Env = process.env): boolean {
  return (env.VITEST ?? "") !== "" || env.NODE_ENV === "test";
}

/** The provider gate. Returns the provider a row may carry, or throws. */
export function persistableProvider(provider: string, env: Env = process.env): StockLibraryProvider {
  if (provider === "pexels") return "pexels";
  if (provider === "fake") {
    if (fakeStockAllowed(env)) return "fake";
    throw new StockRecordError(
      "fake_outside_tests",
      "A fake stock record is a test artifact and is never persisted outside a test (ADR-0020 decision 4).",
    );
  }
  throw new StockRecordError("provider_refused", `Stock provider ${provider} is not persisted: INV-29 approves Pexels only for v1.`);
}

/** ADR-0020 decision 1: landscape, at least 2400 px wide, width over height 1.3 to 2.0. */
export function meetsStockFloors(width: number, height: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return false;
  const ratio = width / height;
  return width >= STOCK_MIN_WIDTH && ratio >= STOCK_MIN_RATIO && ratio <= STOCK_MAX_RATIO;
}

const EXTENSION: Record<StockPhotoRow["contentType"], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** `stock-photos/<id>/source.<ext>`: 0011 ties the path to the row's own id. */
export function stockStoragePath(id: string, contentType: StockPhotoRow["contentType"]): string {
  return `${STOCK_BUCKET}/${id}/source.${EXTENSION[contentType]}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

const nonBlank = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

/** The subject for a pack, only when it is on the allowlist for the live kind. */
export function allowlistedSubject(pack: PackId, subjectId: string): StockSubject {
  const subject = stockSubject(pack, subjectId);
  if (!subject || !subject.eligibleKinds.includes("atmosphere") || !isAllowlistedStockQuery(pack, subject.query)) {
    throw new StockRecordError(
      "subject_not_allowlisted",
      `Subject ${subjectId} is not an atmosphere subject on the ${pack} allowlist (src/lib/industry/stock-subjects.ts).`,
    );
  }
  return subject;
}

/**
 * Every field 0011 demands of a `pexels` row, checked the way 0011 checks it.
 * Returns the names that fail, empty when the row would insert. The fake is
 * held to presence only: its URLs sit on a reserved test host.
 */
export function provenanceProblems(
  row: Pick<
    StockPhotoInsert,
    | "provider"
    | "providerPhotoId"
    | "providerPageUrl"
    | "photographerName"
    | "photographerUrl"
    | "licenseName"
    | "termsUrl"
    | "termsVersion"
    | "termsReadOn"
    | "retrievedAt"
    | "sourceUrl"
    | "sourceSha256"
    | "storagePath"
  >,
): string[] {
  const problems: string[] = [];
  const text = [
    ["providerPhotoId", row.providerPhotoId],
    ["providerPageUrl", row.providerPageUrl],
    ["photographerName", row.photographerName],
    ["photographerUrl", row.photographerUrl],
    ["licenseName", row.licenseName],
    ["termsUrl", row.termsUrl],
    ["termsVersion", row.termsVersion],
    ["sourceUrl", row.sourceUrl],
    ["sourceSha256", row.sourceSha256],
  ] as const;
  for (const [name, value] of text) if (!nonBlank(value)) problems.push(name);
  if (!nonBlank(row.termsReadOn) || !CALENDAR_DATE.test(row.termsReadOn)) problems.push("termsReadOn");
  if (!nonBlank(row.retrievedAt) || Number.isNaN(Date.parse(row.retrievedAt))) problems.push("retrievedAt");
  if (!SHA256.test(row.sourceSha256 ?? "") && !problems.includes("sourceSha256")) problems.push("sourceSha256");
  if (!/^stock-photos\/[0-9a-f-]{36}\//.test(row.storagePath ?? "")) problems.push("storagePath");
  if (row.provider !== "pexels") return problems;

  const startsWith = (value: string, prefix: string) => typeof value === "string" && value.startsWith(prefix);
  const add = (name: string) => {
    if (!problems.includes(name)) problems.push(name);
  };
  if (!startsWith(row.providerPageUrl, PEXELS_PAGE_PREFIX)) add("providerPageUrl");
  if (!startsWith(row.photographerUrl, PEXELS_PAGE_PREFIX)) add("photographerUrl");
  if (!startsWith(row.sourceUrl, PEXELS_IMAGE_PREFIX)) add("sourceUrl");
  if (row.termsUrl !== PEXELS_TERMS_URL_PINNED) add("termsUrl");
  if (!PEXELS_LICENSE_NAMES.includes(row.licenseName)) add("licenseName");
  return problems;
}

export interface LibraryInsertContext {
  readonly id: string;
  readonly pack: PackId;
  readonly subjectId: string;
  readonly env?: Env;
}

/**
 * A pending library row from an adapter fetch. Refuses a record the adapter
 * did not mint (`isStockProvenance`), a provider other than pexels (fake
 * under test only), a subject off the allowlist, a source under the floors,
 * and any field 0011 would refuse.
 */
export function libraryInsertFrom(result: StockFetchResult, context: LibraryInsertContext): StockPhotoInsert {
  const record = result.provenance;
  if (!isStockProvenance(record)) {
    throw new StockRecordError("not_minted", "Stock provenance refused: the record was not minted by the stock adapter (INV-14).");
  }
  const provider = persistableProvider(record.provider, context.env);
  if (record.license !== record.provider) {
    throw new StockRecordError("field_invalid", "Stock provenance refused: the record's licence does not name its provider.");
  }
  if (!UUID.test(context.id)) throw new StockRecordError("field_invalid", "Stock library id must be a uuid.");
  const subject = allowlistedSubject(context.pack, context.subjectId);
  if (provider === "pexels" && !meetsStockFloors(result.width, result.height)) {
    throw new StockRecordError(
      "below_floor",
      `Stock photo ${record.providerPhotoId} is under ADR-0020's floors (landscape, width at least ${STOCK_MIN_WIDTH}, ratio ${STOCK_MIN_RATIO} to ${STOCK_MAX_RATIO}).`,
    );
  }

  const row: StockPhotoInsert = {
    id: context.id,
    provider,
    providerPhotoId: record.providerPhotoId,
    pack: context.pack,
    subjectId: subject.id,
    kind: "atmosphere",
    altText: subject.alt,
    contentType: result.contentType,
    width: result.width,
    height: result.height,
    providerPageUrl: record.sourcePageUrl,
    photographerName: record.photographerName,
    photographerUrl: record.photographerProfileUrl,
    licenseName: record.licenseName,
    termsUrl: record.termsUrl,
    termsVersion: record.termsVersion,
    termsReadOn: record.termsReadOn,
    retrievedAt: record.retrievedAt,
    sourceUrl: record.sourceUrl,
    sourceSha256: record.sourceSha256,
    storagePath: stockStoragePath(context.id, result.contentType),
  };
  if (result.sha256 !== record.sourceSha256) {
    throw new StockRecordError("field_invalid", "Stock provenance refused: the hash of the bytes does not match the record.");
  }
  const problems = provenanceProblems(row);
  if (problems.length > 0) {
    throw new StockRecordError("field_invalid", `Stock provenance refused; missing or invalid: ${problems.join(", ")}.`);
  }
  return row;
}

/**
 * The tenant `media` row for an approved library photo: every INV-29 field
 * copied, review fields included, consent null (the table method writes it).
 * Refuses anything not approved (bound 7: only approved renders).
 */
export function tenantMediaFrom(photo: StockPhotoRow, env: Env = process.env): StockMediaInsert {
  const provider = persistableProvider(photo.provider, env);
  if (photo.status !== "approved" || !nonBlank(photo.reviewedAt) || !nonBlank(photo.reviewedBy)) {
    throw new StockRecordError("not_approved", `Stock photo ${photo.id} is ${photo.status}; only an approved photo is placed (INV-29 bound 7).`);
  }
  const problems = provenanceProblems(photo);
  if (problems.length > 0) {
    throw new StockRecordError("field_invalid", `Stock library row ${photo.id} is incomplete: ${problems.join(", ")}.`);
  }
  return {
    license: provider,
    stockPhotoId: photo.id,
    storagePath: photo.storagePath,
    altText: photo.altText,
    // The one Pexels credit template (bound 6); a fake row says what it is.
    attribution: provider === "pexels" ? pexelsCredit(photo.photographerName) : `Fixture photo by ${photo.photographerName}`,
    providerPhotoId: photo.providerPhotoId,
    providerPageUrl: photo.providerPageUrl,
    photographerName: photo.photographerName,
    photographerUrl: photo.photographerUrl,
    licenseName: photo.licenseName,
    termsUrl: photo.termsUrl,
    termsVersion: photo.termsVersion,
    termsReadOn: photo.termsReadOn,
    retrievedAt: photo.retrievedAt,
    sourceUrl: photo.sourceUrl,
    sourceSha256: photo.sourceSha256,
    reviewStatus: "approved",
    reviewedAt: photo.reviewedAt,
    reviewedBy: photo.reviewedBy,
  };
}

/** Every stock row's slot; exported so tests and the pg proof use the same value. */
export const STOCK_SLOT = STOCK_MEDIA_SLOT;

/**
 * The INV-29 bound 3 attestation an approval records, naming every trade in
 * the pack's examples, because approval attests bound 3 for all of them
 * (ADR-0020 decision 3). The operator affirms it with `--attest`.
 */
export function stockAttestation(pack: PackId, operator: string, altText: string): string {
  const trades = PACKS[pack].examples.join(", ");
  return (
    `I, ${operator}, reviewed this photo at full size and attest, under INV-29 bound 3, that it shows no identifiable ` +
    "person at any size; no visible trademark, logo, brand or lettering, on vehicles included; no identifiable building, " +
    `home or storefront; no finished result of any trade in the ${PACKS[pack].label} pack (${trades}); nothing that could ` +
    `pass for a before or an after; and no work of art. The alt text "${altText}" describes only what is in frame.`
  );
}
