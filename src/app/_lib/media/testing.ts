import { createHash, randomUUID } from "node:crypto";
import { DbError } from "@/lib/providers/db";
import { finishForStorage } from "@/lib/providers/stock/provenance";
import { memoryStockMediaOpsReads } from "@/app/_lib/ops/stock-testing";
import type { StockCandidate, StockFetchResult, StockProvider, StockSearchArgs, StockSearchPage } from "@/lib/providers/stock";
import {
  STOCK_MEDIA_SLOT,
  type StockBytesStore,
  type StockMediaRow,
  type StockPhotoInsert,
  type StockPhotoRow,
  type StockPhotosTable,
  type StockTables,
} from "./stock-tables";
import type { StockBytesHygiene } from "@/lib/providers/storage/types";

/**
 * Test doubles for the stock store. Not a test file.
 *
 * `memoryStockTables` mirrors 0011's rules that a caller can observe:
 * pending-only inserts, idempotency by (provider, photo, pack) and by
 * (tenant, photo), the three status moves and nothing else, a withdrawal
 * keeping the approval record, provider `pexels` or (here only) `fake`. Not
 * parity and not proof: the scratch-Postgres suite (`stock.pg.test.ts`) is
 * where 0011 itself is proven.
 *
 * `pexelsDouble` is a provider named `pexels` that never touches the network:
 * candidates carry Pexels-shaped URLs, the pinned terms, and a size the floors
 * accept, and every record is minted by the adapter's own `finishForStorage`,
 * so `isStockProvenance` holds exactly as it will for the live adapter.
 */

const clone = <T>(value: T): T => structuredClone(value);

export interface MemoryStockTables extends StockTables {
  readonly photos: Map<string, StockPhotoRow>;
  readonly media: Map<string, StockMediaRow>;
}

export function memoryStockTables(options: { knownSlugs?: readonly string[]; now?: () => Date } = {}): MemoryStockTables {
  const photos = new Map<string, StockPhotoRow>();
  const media = new Map<string, StockMediaRow>();
  const now = options.now ?? (() => new Date());
  const tenantIds = new Map<string, string>();
  const tenantId = (slug: string): string => {
    if (options.knownSlugs && !options.knownSlugs.includes(slug)) {
      throw new DbError("not_found", "stockMedia.insertFromLibrary");
    }
    let id = tenantIds.get(slug);
    if (!id) {
      id = randomUUID();
      tenantIds.set(slug, id);
    }
    return id;
  };

  const move = (id: string, from: StockPhotoRow["status"], patch: Partial<StockPhotoRow>): StockPhotoRow => {
    const row = photos.get(id);
    if (!row) throw new DbError("not_found", "stockPhotos.review");
    if (row.status !== from) throw new DbError("conflict", "stockPhotos.review");
    const next = { ...row, ...patch } as StockPhotoRow;
    photos.set(id, next);
    return clone(next);
  };

  const stockPhotos: StockPhotosTable = {
    async insertPending(input) {
      if ((input.provider as string) !== "pexels" && (input.provider as string) !== "fake") {
        throw new DbError("constraint", "stockPhotos.insertPending", { code: "23514", constraint: "stock_photos_pexels_only" });
      }
      const existing = [...photos.values()].find(
        (p) => p.provider === input.provider && p.providerPhotoId === input.providerPhotoId && p.pack === input.pack,
      );
      if (existing) return { inserted: false, photo: clone(existing) };
      const row: StockPhotoRow = {
        ...input,
        status: "pending",
        reviewedAt: null,
        reviewedBy: null,
        reviewAttestation: null,
        withdrawnAt: null,
        withdrawnBy: null,
        createdAt: now().toISOString(),
      };
      photos.set(row.id, row);
      return { inserted: true, photo: clone(row) };
    },
    async getById(id) {
      const row = photos.get(id);
      return row ? clone(row) : null;
    },
    async findByProviderPhoto(provider, providerPhotoId, pack) {
      const row = [...photos.values()].find((p) => p.provider === provider && p.providerPhotoId === providerPhotoId && p.pack === pack);
      return row ? clone(row) : null;
    },
    async approve(id, a) {
      return move(id, "pending", { status: "approved", reviewedBy: a.reviewedBy, reviewedAt: a.reviewedAt, reviewAttestation: a.attestation });
    },
    async reject(id, r) {
      return move(id, "pending", { status: "rejected", reviewedBy: r.reviewedBy, reviewedAt: r.reviewedAt });
    },
    async withdraw(id, w) {
      // Records the reason code as 0020's `withdraw_reason` would (INV-29 P3
      // SR1), ahead of the db provider's row type carrying it.
      const reason = (w as { reason?: unknown }).reason;
      const patch = { status: "withdrawn", withdrawnBy: w.withdrawnBy, withdrawnAt: w.withdrawnAt, ...(typeof reason === "string" ? { withdrawReason: reason } : {}) };
      return move(id, "approved", patch as Partial<StockPhotoRow>);
    },
    async listApproved(pack, kind) {
      return [...photos.values()]
        .filter((p) => p.pack === pack && p.kind === kind && p.status === "approved")
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(clone);
    },
    async listAll() {
      return [...photos.values()]
        .sort((a, b) => a.pack.localeCompare(b.pack) || a.subjectId.localeCompare(b.subjectId) || a.createdAt.localeCompare(b.createdAt))
        .map(clone);
    },
  };

  const stockMedia: StockTables["stockMedia"] = {
    ...memoryStockMediaOpsReads(media),
    async insertFromLibrary(slug, input) {
      const tid = tenantId(slug);
      if (!photos.has(input.stockPhotoId)) {
        throw new DbError("constraint", "stockMedia.insertFromLibrary", { code: "23503", constraint: "media_stock_photo_id_fkey" });
      }
      const existing = [...media.values()].find((m) => m.tenantId === tid && m.providerPhotoId === input.providerPhotoId);
      if (existing) return { inserted: false, media: clone(existing) };
      const row: StockMediaRow = { ...input, id: randomUUID(), tenantId: tid, slug, slot: STOCK_MEDIA_SLOT, createdAt: now().toISOString() };
      media.set(row.id, row);
      return { inserted: true, media: clone(row) };
    },
    async listBySlug(slug) {
      return [...media.values()].filter((m) => m.slug === slug).map(clone);
    },
    async markWithdrawn(stockPhotoId) {
      let updated = 0;
      for (const [id, m] of media) {
        if (m.stockPhotoId === stockPhotoId && m.reviewStatus === "approved") {
          media.set(id, { ...m, reviewStatus: "withdrawn" });
          updated += 1;
        }
      }
      return { updated };
    },
  };

  return { stockPhotos, stockMedia, photos, media };
}

export interface MemoryBytesStore extends StockBytesStore, Pick<StockBytesHygiene, "removeRejected"> {
  readonly puts: { storagePath: string; size: number; contentType: string; credit: { photographerName: string; pageUrl: string } }[];
  /** Library ids whose bytes `removeRejected` deleted, in call order. */
  readonly removals: string[];
}

/**
 * `removeFails`: every `removeRejected` throws it, as a Storage outage would.
 * Otherwise the double does what the live store's contract says: it re-reads
 * the row through `library` and refuses (throws) unless it is `rejected`.
 */
export function memoryBytesStore(options: { readonly removeFails?: Error } = {}): MemoryBytesStore {
  const puts: MemoryBytesStore["puts"] = [];
  const removals: string[] = [];
  return {
    puts,
    removals,
    async removeRejected({ stockPhotoId, library }) {
      if (options.removeFails) throw options.removeFails;
      const row = await library.getById(stockPhotoId);
      if (!row) throw Object.assign(new Error("no such row"), { kind: "not_found" });
      if (row.status !== "rejected") throw Object.assign(new Error("not rejected"), { kind: "refused" });
      removals.push(stockPhotoId);
      return { removed: 7 };
    },
    async put({ storagePath, bytes, contentType, credit }) {
      puts.push({ storagePath, size: bytes.length, contentType, credit: { ...credit } });
    },
    // Records puts only and keeps no bytes, so there is never a variant to
    // read. A test that serves bytes uses the provider's `fakeStockBytesStore`.
    async read() {
      return null;
    },
  };
}

// ---------------------------------------------------------- pexels double

export interface PexelsDoubleOptions {
  /** Width and height per candidate, in order. Defaults to three 3000 x 2000. */
  readonly sizes?: readonly { width: number; height: number }[];
  readonly retrievedAt?: Date;
  /** Records every search subject, so a test can prove what reached the provider. */
  readonly searches?: string[];
}

function pexelsCandidate(query: string, index: number, width: number, height: number): StockCandidate {
  const id = String(1_000_000 + (createHash("sha256").update(`${query}|${index}`).digest().readUInt32BE(0) % 8_000_000));
  return {
    provider: "pexels",
    providerPhotoId: id,
    photographer: { name: `Photographer ${index}`, profileUrl: `https://www.pexels.com/@photographer-${index}` },
    previewUrl: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?w=400`,
    fullUrl: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg`,
    sourcePageUrl: `https://www.pexels.com/photo/${id}/`,
    width,
    height,
    license: {
      name: "Pexels License",
      termsUrl: "https://www.pexels.com/terms-of-service/",
      termsVersion: "Last updated: November 15th, 2024",
      termsReadOn: "2026-09-25",
    },
    duties: {
      serve: "store_required",
      attribution: {
        requirement: "requested",
        text: `Photo by Photographer ${index} on Pexels`,
        links: [{ label: `Photographer ${index}`, url: `https://www.pexels.com/@photographer-${index}` }],
      },
      downloadTrigger: null,
    },
  };
}

/** A JPEG magic header plus a per-photo tail, so each candidate hashes differently. */
function jpegBytes(seed: string): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from(seed, "utf8")]);
}

export function pexelsDouble(options: PexelsDoubleOptions = {}): StockProvider {
  const sizes = options.sizes ?? [
    { width: 3000, height: 2000 },
    { width: 3000, height: 2000 },
    { width: 3000, height: 2000 },
  ];
  const retrievedAt = options.retrievedAt ?? new Date("2026-09-25T12:00:00.000Z");

  async function searchPage(args: StockSearchArgs): Promise<StockSearchPage> {
    options.searches?.push(args.subject);
    const candidates = sizes.map((s, i) => pexelsCandidate(args.subject, i + 1, s.width, s.height));
    return {
      candidates,
      page: args.page ?? 1,
      perPage: args.perPage ?? candidates.length,
      totalResults: candidates.length,
      hasNextPage: false,
      dropped: 0,
      rateLimit: { limit: 20_000, remaining: 19_999, resetAt: null, low: false },
      providerLink: { label: "Photos provided by Pexels", url: "https://www.pexels.com" },
    };
  }

  return {
    name: "pexels",
    searchPage,
    async search(args) {
      return (await searchPage(args)).candidates;
    },
    async fetchForStorage(candidate): Promise<StockFetchResult> {
      return finishForStorage({
        provider: "pexels",
        candidate,
        bytes: jpegBytes(candidate.providerPhotoId),
        retrievedAt,
        sourceUrl: candidate.fullUrl,
      });
    },
  };
}

// ------------------------------------------------------ servable stock

/**
 * One library row, Pexels-shaped and complete, under the given id: what a
 * real `stock fetch` records (every INV-29 field, 0011's floors). For tests
 * that need an approved photo without running fetch.
 */
export function libraryRowFor(id: string, overrides: Partial<StockPhotoInsert> = {}): StockPhotoInsert {
  const providerPhotoId = overrides.providerPhotoId ?? String(2_000_000 + (createHash("sha256").update(id).digest().readUInt32BE(0) % 7_000_000));
  return {
    id,
    provider: "pexels",
    providerPhotoId,
    pack: "trades_replacement",
    subjectId: "cumulus-sky",
    kind: "atmosphere",
    altText: "White clouds in a blue sky.",
    contentType: "image/jpeg",
    width: 3000,
    height: 2000,
    providerPageUrl: `https://www.pexels.com/photo/${providerPhotoId}/`,
    photographerName: "A Photographer",
    photographerUrl: "https://www.pexels.com/@a-photographer",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/terms-of-service/",
    termsVersion: "Last updated: November 15th, 2024",
    termsReadOn: "2026-09-25",
    retrievedAt: "2026-09-25T11:00:00.000Z",
    sourceUrl: `https://images.pexels.com/photos/${providerPhotoId}/pexels-photo-${providerPhotoId}.jpeg`,
    sourceSha256: createHash("sha256").update(`bytes:${id}`).digest("hex"),
    storagePath: `stock-photos/${id}/source.jpg`,
    ...overrides,
  };
}

/** Inserts the row and approves it as a named operator, the way the CLI does. */
export async function approvedLibraryPhoto(tables: StockTables, id: string, overrides: Partial<StockPhotoInsert> = {}): Promise<StockPhotoRow> {
  const row = libraryRowFor(id, overrides);
  await tables.stockPhotos.insertPending(row);
  return tables.stockPhotos.approve(id, {
    reviewedBy: "Brendan Operator",
    reviewedAt: "2026-09-25T12:00:00.000Z",
    attestation: `Brendan Operator attests bound 3 for ${row.pack}.`,
  });
}

let landscapeJpeg: Buffer | null = null;

/** A plain decodable 2400 x 1600 JPEG, made once per process. `sharp` loads only when a test asks. */
export async function stockLandscapeJpeg(): Promise<Buffer> {
  if (landscapeJpeg) return landscapeJpeg;
  const { default: sharp } = await import("sharp");
  landscapeJpeg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 70, g: 110, b: 160 } } })
    .jpeg({ quality: 80 })
    .toBuffer();
  return landscapeJpeg;
}

/** Stores the photo's master and six variants through the real re-encode boundary, credited from the row (S8). */
export async function storeLibraryBytes(bytes: StockBytesStore, photo: StockPhotoRow): Promise<void> {
  await bytes.put({
    storagePath: photo.storagePath,
    bytes: await stockLandscapeJpeg(),
    contentType: "image/jpeg",
    credit: { photographerName: photo.photographerName, pageUrl: photo.providerPageUrl },
  });
}
