/**
 * The zod boundary for stock candidates and the one place a provenance record
 * is minted. INV-14: imagery provenance is recorded.
 *
 * Every provider, the fake included, goes through `finishForStorage`, so the
 * rule "a candidate missing a licence field cannot produce a storable record"
 * is enforced once, here, and not re-implemented per provider.
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import { StockError } from "./errors";
import type {
  StockCandidate,
  StockFetchResult,
  StockImageContentType,
  StockProvenance,
  StockProviderName,
  StockSearchArgs,
} from "./types";

const PROVIDER_NAMES = ["unsplash", "pexels", "pixabay", "fake"] as const;

const httpsUrl = z
  .string()
  .max(2048)
  .url()
  .refine((value) => value.startsWith("https://"), { message: "must be an https URL" });

/** UTC instant, `Z` suffix only, so two records always compare as strings. */
const isoInstant = z.string().datetime({ offset: false });

const text = (max: number) => z.string().trim().min(1).max(max);

const dimension = z.number().int().positive().max(20_000);

/** A real calendar date, YYYY-MM-DD, so `2026-02-30` is refused rather than rolled over. */
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, { message: "must be a calendar date" });

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const StockLicenseSchema = z
  .object({
    name: text(200),
    termsUrl: httpsUrl,
    termsVersion: text(120),
    termsReadOn: calendarDate,
  })
  .strict();

const AttributionLinkSchema = z.object({ label: text(120), url: httpsUrl }).strict();

const AttributionDutySchema = z.union([
  z.object({ requirement: z.literal("none") }).strict(),
  z
    .object({
      requirement: z.enum(["required", "requested"]),
      text: text(300),
      links: z.array(AttributionLinkSchema).max(4),
    })
    .strict(),
]);

const DownloadTriggerSchema = z
  .object({ url: httpsUrl, method: z.literal("GET"), authenticated: z.boolean() })
  .strict();

export const StockCandidateSchema = z
  .object({
    provider: z.enum(PROVIDER_NAMES),
    providerPhotoId: text(200),
    photographer: z.object({ name: text(200), profileUrl: httpsUrl }).strict(),
    previewUrl: httpsUrl,
    fullUrl: httpsUrl,
    sourcePageUrl: httpsUrl,
    width: dimension,
    height: dimension,
    license: StockLicenseSchema,
    duties: z
      .object({
        serve: z.enum(["hotlink_required", "store_required", "either"]),
        attribution: AttributionDutySchema,
        downloadTrigger: DownloadTriggerSchema.nullable(),
      })
      .strict(),
  })
  .strict();

/** The persisted record, checked again on the way out so a mapping slip cannot mint a thin one. */
const ProvenanceSchema = z
  .object({
    license: z.enum(PROVIDER_NAMES),
    provider: z.enum(PROVIDER_NAMES),
    providerPhotoId: text(200),
    photographerName: text(200),
    photographerProfileUrl: httpsUrl,
    sourcePageUrl: httpsUrl,
    licenseName: text(200),
    termsUrl: httpsUrl,
    termsVersion: text(120),
    termsReadOn: calendarDate,
    retrievedAt: isoInstant,
    sourceUrl: httpsUrl,
    sourceSha256: sha256Hex,
    attributionRequirement: z.enum(["none", "required", "requested"]),
    attributionText: text(300).nullable(),
  })
  .strict()
  .refine((record) => record.license === record.provider, { message: "license must name the provider", path: ["license"] });

// Compile-time drift checks: a parsed candidate satisfies the hand-written
// interface, and the persisted schema names exactly the record's fields.
type SameKeys<A, B> = [Exclude<keyof A, keyof B>, Exclude<keyof B, keyof A>] extends [never, never] ? true : false;
type PlainProvenance = Omit<StockProvenance, symbol>;
const candidateFits: (value: z.infer<typeof StockCandidateSchema>) => StockCandidate = (value) => value;
const candidateKeys: SameKeys<z.infer<typeof StockCandidateSchema>, StockCandidate> = true;
const provenanceFits: (value: z.infer<typeof ProvenanceSchema>) => PlainProvenance = (value) => value;
const provenanceKeys: SameKeys<z.infer<typeof ProvenanceSchema>, PlainProvenance> = true;
void candidateFits;
void candidateKeys;
void provenanceFits;
void provenanceKeys;

/** Field paths only. A zod message can quote the received value, so it is never used. */
function pathsOf(error: z.ZodError): string {
  const paths = error.issues.map((issue) => (issue.path.length > 0 ? issue.path.join(".") : "(root)"));
  return [...new Set(paths)].join(", ");
}

export function parseStockCandidate(value: unknown): StockCandidate {
  const parsed = StockCandidateSchema.safeParse(value);
  if (!parsed.success) {
    throw new StockError("invalid_candidate", `Stock candidate refused; missing or invalid: ${pathsOf(parsed.error)}`);
  }
  return parsed.data;
}

/** Pexels' documented ceiling for `per_page`. */
export const MAX_STOCK_PER_PAGE = 80;

const SearchArgsSchema = z
  .object({
    subject: z.string().trim().min(1).max(120),
    orientation: z.enum(["landscape", "portrait", "square"]),
    page: z.number().int().min(1).max(100).default(1),
    perPage: z.number().int().min(1).max(MAX_STOCK_PER_PAGE).optional(),
  })
  .strict();

export type ParsedStockSearchArgs = z.infer<typeof SearchArgsSchema>;

export function parseStockSearchArgs(value: StockSearchArgs): ParsedStockSearchArgs {
  const parsed = SearchArgsSchema.safeParse(value);
  if (!parsed.success) {
    throw new StockError("invalid_request", `Stock search refused; missing or invalid: ${pathsOf(parsed.error)}`);
  }
  return parsed.data;
}

const minted = new WeakSet<object>();

/**
 * True only for the exact object `provenanceFor` returned. A spread copy, a
 * cast literal or a deserialized row is false, so a persistence helper can
 * refuse anything that did not come through the gate.
 */
export function isStockProvenance(value: unknown): value is StockProvenance {
  return typeof value === "object" && value !== null && minted.has(value);
}

/** What the fetch itself contributes to the record: when, from where, and the hash of what arrived. */
export interface StockFetchFacts {
  readonly retrievedAt: Date;
  /** The exact URL the bytes were fetched from. */
  readonly sourceUrl: string;
  /** Hex SHA-256 of the bytes as received. */
  readonly sourceSha256: string;
}

/**
 * The one mint. Parses the candidate (so an incomplete licence refuses here
 * with `invalid_candidate`), builds the record, parses the record, freezes it.
 */
export function provenanceFor(candidate: unknown, facts: StockFetchFacts): StockProvenance {
  const c = parseStockCandidate(candidate);
  const retrievedAt = facts?.retrievedAt;
  if (!(retrievedAt instanceof Date) || Number.isNaN(retrievedAt.getTime())) {
    throw new StockError("invalid_candidate", "Stock provenance refused; missing or invalid: retrievedAt", {
      providerPhotoId: c.providerPhotoId,
    });
  }
  const attribution = c.duties.attribution;
  const plain = {
    license: c.provider,
    provider: c.provider,
    providerPhotoId: c.providerPhotoId,
    photographerName: c.photographer.name,
    photographerProfileUrl: c.photographer.profileUrl,
    sourcePageUrl: c.sourcePageUrl,
    licenseName: c.license.name,
    termsUrl: c.license.termsUrl,
    termsVersion: c.license.termsVersion,
    termsReadOn: c.license.termsReadOn,
    retrievedAt: retrievedAt.toISOString(),
    sourceUrl: facts.sourceUrl,
    sourceSha256: facts.sourceSha256,
    attributionRequirement: attribution.requirement,
    attributionText: attribution.requirement === "none" ? null : attribution.text,
  };
  const parsed = ProvenanceSchema.safeParse(plain);
  if (!parsed.success) {
    throw new StockError("invalid_candidate", `Stock provenance refused; missing or invalid: ${pathsOf(parsed.error)}`, {
      providerPhotoId: c.providerPhotoId,
    });
  }
  const record = Object.freeze(parsed.data) as StockProvenance;
  minted.add(record);
  return record;
}

/** Magic bytes only. The extension and Content-Type are the sender's claim, not a fact. */
export function sniffImageType(bytes: Uint8Array): StockImageContentType | null {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => at(i) === b)) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Larger than any provider's full-size rendition we would ask for; a guard, not a target. */
export const MAX_STOCK_BYTES = 25 * 1024 * 1024;

/**
 * The shared tail of every provider's `fetchForStorage`. The provider fetches
 * the bytes only after `assertStorable` passes; this checks them and mints the
 * record.
 */
export function finishForStorage(args: {
  provider: StockProviderName;
  candidate: StockCandidate;
  bytes: Uint8Array;
  retrievedAt: Date;
  /** The exact URL the provider fetched `bytes` from. */
  sourceUrl: string;
}): StockFetchResult {
  const c = assertStorable(args.provider, args.candidate);
  const { bytes } = args;
  if (bytes.length === 0 || bytes.length > MAX_STOCK_BYTES) {
    throw new StockError("malformed_response", "Stock image size is outside the accepted range", {
      providerPhotoId: c.providerPhotoId,
    });
  }
  const contentType = sniffImageType(bytes);
  if (!contentType) {
    throw new StockError("malformed_response", "Stock image is not JPEG, PNG or WebP", {
      providerPhotoId: c.providerPhotoId,
    });
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const provenance = provenanceFor(c, { retrievedAt: args.retrievedAt, sourceUrl: args.sourceUrl, sourceSha256: sha256 });
  return {
    bytes,
    contentType,
    sha256,
    sourceUrl: provenance.sourceUrl,
    width: c.width,
    height: c.height,
    provenance,
  };
}

/**
 * Runs before any bytes are fetched: the zod gate, the provider match, and the
 * serve policy. A hotlink-required provider's photo may not be copied into our
 * storage, so no fetch happens at all.
 */
export function assertStorable(provider: StockProviderName, candidate: unknown): StockCandidate {
  const c = parseStockCandidate(candidate);
  if (c.provider !== provider) {
    throw new StockError("invalid_candidate", `Stock candidate belongs to ${c.provider}, not ${provider}`, {
      providerPhotoId: c.providerPhotoId,
    });
  }
  if (c.duties.serve === "hotlink_required") {
    throw new StockError(
      "storage_forbidden",
      `${c.provider} requires its own image URLs to be served, so its photos are not stored (INV-14, docs/03 stock ruling)`,
      { providerPhotoId: c.providerPhotoId },
    );
  }
  return c;
}
