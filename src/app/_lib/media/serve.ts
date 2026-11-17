import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { refusalBody } from "@/app/_lib/preview-gate";
import { PREVIEW_COOKIE, verifyPreviewToken, type PreviewEnv } from "@/app/_lib/preview-token";
import { tenantSlugFromHost } from "@/middleware";
import { isOwnDomain, normalizeRequestHost, splitWww } from "@/lib/domains/host";
import { resolveCustomDomain } from "@/lib/domains/resolve";
import { isPublicTenant } from "@/lib/domains/published";
import { ownerVariantPath, parseOwnerMasterPath, parseStockStoragePath, stockVariantPath } from "@/lib/providers/storage/paths";
import type {
  OwnerBytesStore,
  StockBytesStore,
  StockVariantFormat,
  StockVariantObject,
  StockVariantWidth,
} from "@/lib/providers/storage/types";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import { placeholderVariant } from "./placeholder";
import { STOCK_MEDIA_SLOT, stockTablesFrom, type StockTables } from "./stock-tables";

/**
 * Serving a placed stock photo from our own origin. INV-29 S2, ADR-0020
 * decision 5, ADR-0021 decision 1, sprint 2026-09-25-q wave 2c.
 *
 *   GET /_media/<tenant media id>/<640|1280|1920>.<avif|webp>
 *
 * The band DRESS places names these URLs (`src/lib/pipeline/stock.ts`,
 * `MEDIA_ROUTE`), root relative, so the image loads from the tenant host the
 * page came from. That is the point of S2: the visitor's browser never
 * contacts Pexels or Supabase, and no bucket URL, signed or not, appears in a
 * page or a response. The bytes are read server side and streamed back as the
 * body; there is no redirect to Storage on any path.
 *
 * THE GATE. The middleware runs on `/_media` (its matcher excludes only
 * `_next/static`, `_next/image`, `favicon.ico` and `api/`), so on a preview
 * host the request passes the same share-cookie check as the site's pages
 * before it is rewritten to `/site/_media/...`, and an unknown host or a
 * refused visitor gets the gate's own 404. The control host refuses `/_media`
 * in the middleware too. This handler then checks again, on its own, because
 * `/_media` looks like a static asset path and a later matcher edit that
 * excludes it would otherwise hand the tenant header to the visitor:
 *   1. the slug is derived from the Host header here and must equal the
 *      middleware's `x-northlight-slug`;
 *   2. the preview cookie must verify for that slug, exactly as the
 *      middleware verified it (an admitted request always carries it, since
 *      admission is by cookie only).
 * Every refusal is the gate's 404 with noindex and no-store: a 403 or a 400
 * would say that a tenant, a row or a file exists.
 *
 * THE ROW. The media id is looked up among the host's tenant's rows only
 * (`stockMedia.listBySlug(slug)`), so another tenant's id is not found rather
 * than refused. The row must be a Pexels stock row in the stock slot, review
 * status approved, and its library photo must still be approved: withdraw
 * moves the library row first and the tenant rows second (P3), and the
 * library check closes the window between the two. The variant path is
 * derived from the row by `stockVariantPath` and nothing else.
 *
 * CACHING: `no-store, private`, the same as every page on a preview host. The
 * URL embeds an opaque tenant media id and the bytes under it are never
 * overwritten (ADR-0021 decision 4), so an immutable cache would be safe for
 * the bytes' sake. It is refused for the gate's sake: a shared cache that
 * held this response would replay it to a visitor with no cookie, which is
 * the failure the middleware's own header comment names, and a withdrawal
 * (P3) must stop the next request, not the next cache expiry. The band is
 * lazy, below the fold and about 120 KB, and preview traffic is a handful of
 * people per tenant, so the cost is small. Revisit only with published
 * sites, which have no share gate.
 *
 * Files mode has no stock library (the library is database only, like
 * `/ops/stock`), so every stock request there is the 404.
 *
 * OWNER PHOTOS (ADR-0019 decisions 6 and 7, sprint 2026-09-25-s). An approved
 * owner photo's variants serve at the same path shape, behind the same gate,
 * with the same refusals and headers. The row is looked up only as the host
 * tenant's (`ownerMedia.getById(slug, id)`), and it must be an owner upload,
 * review status approved (pending, rejected and withdrawn all refuse: only
 * approved renders, decision 6), under a consent grant that is not revoked
 * (the owner took the permission back), with its master at the one path 0012
 * allows. The variant path is derived from that master path by the storage
 * provider's `ownerVariantPath` and read through the owner store, which
 * refuses a path under any other tenant before a request. The master itself
 * never serves: `read` takes variant paths only. In files mode the owner
 * store is the keyless dev fake when `NORTHLIGHT_OWNER_BYTES=memory` is set,
 * and absent (the 404) otherwise.
 *
 * HELD PHOTOS (issue #257). A media id with an open hold on the host tenant
 * (`site_photo_holds`, a take-down request named it or ops held it) serves
 * the plain placeholder (`./placeholder.ts`) in the asked format, after the
 * same gate and parse and with the same headers, from the next request. The
 * real bytes are not read. A restore or a removal closes the hold, and the
 * next request serves the photo again or refuses it as withdrawn. The
 * operator's back-office serve (`src/app/_lib/ops/site-media.ts`) calls
 * `resolveServableVariant` directly and still shows the real photo.
 */

export const MEDIA_WIDTHS = ["640", "1280", "1920"] as const;
export const MEDIA_FORMATS = ["avif", "webp"] as const;

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The two path segments after `/_media`, parsed. Anything else is the 404. */
export const MediaPath = z
  .object({
    mediaId: z.string().regex(LOWER_UUID),
    file: z.string().regex(/^(640|1280|1920)\.(avif|webp)$/),
  })
  .strict()
  .transform(({ mediaId, file }) => {
    const [width, format] = file.split(".") as [(typeof MEDIA_WIDTHS)[number], StockVariantFormat];
    return { mediaId, width: Number(width) as StockVariantWidth, format };
  });

export type MediaPath = z.infer<typeof MediaPath>;

export interface OwnerServeDeps {
  readonly tables: Pick<PhotoTables, "ownerMedia" | "sitePhotoGrants">;
  readonly bytes: Pick<OwnerBytesStore, "read">;
}

export interface MediaServeDeps {
  /** The stock library and tenant stock rows. Absent in files mode. */
  readonly tables?: Pick<StockTables, "stockPhotos" | "stockMedia">;
  readonly bytes?: Pick<StockBytesStore, "read">;
  /** Owner photos. Absent where no owner store is wired. */
  readonly owner?: OwnerServeDeps;
}

export type ServableVariant =
  | { readonly kind: "ok"; readonly object: StockVariantObject }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable" };

/** AVIF is an ISO-BMFF `ftyp` box with an avif or avis brand; WebP is a RIFF container naming WEBP. */
export function bytesAre(format: StockVariantFormat, bytes: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length < 12) return false;
  if (format === "webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  return ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12));
}

/**
 * The variant this tenant may serve for this path, or why not. Reads only the
 * host tenant's rows. Never throws for a missing thing; a storage failure is
 * `unavailable`.
 */
export async function resolveServableVariant(slug: string, path: MediaPath, deps: MediaServeDeps): Promise<ServableVariant> {
  if (deps.tables && deps.bytes) {
    const stock = await resolveStockVariant(slug, path, { tables: deps.tables, bytes: deps.bytes });
    if (stock.kind !== "not_found") return stock;
  }
  if (deps.owner) return resolveOwnerVariant(slug, path, deps.owner);
  return { kind: "not_found" };
}

async function resolveStockVariant(
  slug: string,
  path: MediaPath,
  deps: { tables: Pick<StockTables, "stockPhotos" | "stockMedia">; bytes: Pick<StockBytesStore, "read"> },
): Promise<ServableVariant> {
  const rows = await deps.tables.stockMedia.listBySlug(slug);
  const row = rows.find((r) => r.id === path.mediaId);
  if (!row || row.slug !== slug) return { kind: "not_found" };
  if (row.license !== "pexels" || row.slot !== STOCK_MEDIA_SLOT || row.reviewStatus !== "approved") return { kind: "not_found" };

  const library = await deps.tables.stockPhotos.getById(row.stockPhotoId);
  if (!library || library.status !== "approved") return { kind: "not_found" };

  // The bytes live under the library row's id (0011 ties storage_path to it).
  if (parseStockStoragePath(row.storagePath)?.id !== row.stockPhotoId) return { kind: "not_found" };
  const variant = stockVariantPath(row.storagePath, path.width, path.format);
  if (!variant) return { kind: "not_found" };

  let object: StockVariantObject | null;
  try {
    object = await deps.bytes.read(variant);
  } catch {
    return { kind: "unavailable" };
  }
  return checked(object, path);
}

/** An approved owner photo of this tenant, under a live grant, read through the owner store. */
export async function resolveOwnerVariant(slug: string, path: MediaPath, deps: OwnerServeDeps): Promise<ServableVariant> {
  const row = await deps.tables.ownerMedia.getById(slug, path.mediaId);
  if (!row || row.slug !== slug || row.id !== path.mediaId) return { kind: "not_found" };
  if (row.license !== "owner_upload" || row.reviewStatus !== "approved") return { kind: "not_found" };

  const grant = await deps.tables.sitePhotoGrants.getById(slug, row.consentGrantId);
  if (!grant || grant.revokedAt !== null || grant.tenantId !== row.tenantId) return { kind: "not_found" };

  const master = parseOwnerMasterPath(row.storagePath);
  if (!master || master.mediaId !== row.id || master.tenantId !== row.tenantId) return { kind: "not_found" };
  const variant = ownerVariantPath(row.storagePath, path.width, path.format);
  if (!variant) return { kind: "not_found" };

  let object: StockVariantObject | null;
  try {
    object = await deps.bytes.read({ tenantId: row.tenantId, path: variant });
  } catch {
    return { kind: "unavailable" };
  }
  return checked(object, path);
}

function checked(object: StockVariantObject | null, path: MediaPath): ServableVariant {
  if (!object) return { kind: "not_found" };
  if (object.contentType !== `image/${path.format}` || !bytesAre(path.format, object.bytes)) return { kind: "not_found" };
  return { kind: "ok", object };
}

// ------------------------------------------------------------ responses

/** Headers every `/_media` answer carries, served or refused. INV-10. */
function gateHeaders(headers: Headers): Headers {
  headers.set("cache-control", "no-store, private");
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

export function mediaRefusal(): NextResponse {
  return new NextResponse(refusalBody(), { status: 404, headers: gateHeaders(new Headers({ "content-type": "text/html; charset=utf-8" })) });
}

function mediaUnavailable(): NextResponse {
  return new NextResponse(null, { status: 503, headers: gateHeaders(new Headers({ "retry-after": "30" })) });
}

function mediaServed(object: StockVariantObject): NextResponse {
  const headers = gateHeaders(new Headers({ "content-type": object.contentType, "content-length": String(object.bytes.length) }));
  // Our own pages only. A self-hosted copy of a Pexels photo is not a
  // hotlink source for anyone else's page (INV-29, bound 2's self-hosting).
  headers.set("cross-origin-resource-policy", "same-origin");
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(object.bytes);
      controller.close();
    },
  });
  return new NextResponse(body, { status: 200, headers });
}

// ----------------------------------------------------------- the handler

let installed: MediaServeDeps | null = null;
let liveBytes: Pick<StockBytesStore, "read"> | null = null;

/**
 * Test hook: the tables and bytes store `/_media` reads, or `null` to go back
 * to the backend's. Never called from app code.
 */
export function setMediaServeDepsForTests(deps: MediaServeDeps | null): void {
  installed = deps;
}

const BACKEND: DataBackend = selectDataBackend();

let liveOwnerBytes: Pick<OwnerBytesStore, "read"> | null = null;

/** Files mode's owner photos: the photo state and the dev owner store, or none when no owner store is wired. */
async function filesOwnerDeps(): Promise<OwnerServeDeps | null> {
  const { ownerBytesFor, photoTablesFor } = await import("@/app/_lib/photos/wiring");
  try {
    return { tables: photoTablesFor("files"), bytes: ownerBytesFor("files") };
  } catch {
    return null;
  }
}

async function defaultDeps(): Promise<MediaServeDeps | null> {
  if (installed) return installed;
  if (BACKEND === "files") {
    const owner = await filesOwnerDeps();
    return owner ? { owner } : null;
  }
  if (!liveBytes || !liveOwnerBytes) {
    // Loaded on first use, never at module load: the stores run the
    // server-only guard and need the service-role configuration, which a
    // build or a files-mode process does not have.
    const { supabaseStockBytesStore } = await import("@/lib/providers/storage/supabase");
    const { supabaseOwnerBytesStore } = await import("@/lib/providers/storage/owner-supabase");
    liveBytes = supabaseStockBytesStore();
    liveOwnerBytes = supabaseOwnerBytesStore();
  }
  const { photoTablesFrom } = await import("@/app/_lib/photos/tables");
  return { tables: stockTablesFrom(storeDb()), bytes: liveBytes, owner: { tables: photoTablesFrom(storeDb()), bytes: liveOwnerBytes } };
}

/**
 * The whole `/_media` request: the gate, the parse, the row, the bytes.
 * `env` is the preview secret's source, for tests.
 */
export async function serveMedia(
  req: NextRequest,
  segments: { mediaId?: unknown; file?: unknown },
  opts: {
    env?: PreviewEnv;
    now?: Date;
    resolveDomain?: (apex: string) => Promise<string | null>;
    isPublished?: (slug: string) => Promise<boolean>;
    /** Issue #257: the ids held on this tenant. Omitted, `heldMediaIds`, which never throws. */
    held?: (slug: string) => Promise<ReadonlySet<string>>;
  } = {},
): Promise<NextResponse> {
  const headerSlug = req.headers.get("x-northlight-slug");
  const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
  const previewSlug = tenantSlugFromHost(host);
  let hostSlug: string | null;
  if (previewSlug !== null) {
    if (!headerSlug || !previewSlug || previewSlug !== headerSlug) return mediaRefusal();
    const cookie = req.cookies.get(PREVIEW_COOKIE)?.value ?? "";
    const verdict = await verifyPreviewToken(previewSlug, cookie, { ...(opts.env ? { env: opts.env } : {}), ...(opts.now ? { now: opts.now } : {}) });
    // ADR-0034: a published tenant's own subdomain needs no cookie. Asked
    // again here, through the same SQL rule the middleware used.
    if (!verdict.ok && !(await (opts.isPublished ?? isPublicTenant)(previewSlug))) return mediaRefusal();
    hostSlug = previewSlug;
  } else {
    // ADR-0030: a custom domain is resolved again here, through the same SQL
    // rule the middleware used, and must name the same tenant. A published
    // site's images need no preview cookie; an unresolved host gets nothing.
    const normalized = normalizeRequestHost(host);
    if (!headerSlug || normalized === null || isOwnDomain(normalized)) return mediaRefusal();
    const resolved = await (opts.resolveDomain ?? resolveCustomDomain)(splitWww(normalized).apex);
    if (resolved === null || resolved !== headerSlug) return mediaRefusal();
    hostSlug = resolved;
  }

  const parsed = MediaPath.safeParse({ mediaId: segments.mediaId, file: segments.file });
  if (!parsed.success) return mediaRefusal();

  // Issue #257: a held photo is the placeholder until ops removes or restores it.
  if ((await (opts.held ?? heldMediaIds)(hostSlug)).has(parsed.data.mediaId)) return mediaServed(placeholderVariant(parsed.data.format));

  let deps: MediaServeDeps | null;
  try {
    deps = await defaultDeps();
  } catch {
    return mediaUnavailable();
  }
  if (!deps) return mediaRefusal();

  let outcome: ServableVariant;
  try {
    outcome = await resolveServableVariant(hostSlug, parsed.data, deps);
  } catch {
    return mediaUnavailable();
  }
  if (outcome.kind === "unavailable") return mediaUnavailable();
  if (outcome.kind === "not_found") return mediaRefusal();
  return mediaServed(outcome.object);
}
