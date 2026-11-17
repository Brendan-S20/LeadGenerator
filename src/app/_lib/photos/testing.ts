import { fakeOwnerBytesStore, type FakeOwnerBytesStore } from "@/lib/providers/storage";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { TenantFacts } from "./link";
import type { ReviewTables } from "./review-tables";
import { emptyPhotoState, photoTablesOverState, reviewTablesOverState, type PhotoState, type PhotoStateAccess } from "./state";
import type { OwnerBytesStore, PhotoTables } from "./tables";
import type { UploadDeps } from "./upload";

/**
 * Test support for owner photo links. Not a test file.
 *
 * `photoWorld` is a whole small world in memory: tenants with their claim
 * state, account and pack, the photo tables over one state object (the same
 * `photoTablesOverState` the files backend runs), the storage provider's
 * keyless `fakeOwnerBytesStore` (the real ADR-0019 re-encode, a Map for a
 * bucket), and a clock the test moves.
 *
 * Every image here is synthetic, made by the encoder in the test (the INV-14
 * ruling's proof rule: never a real owner's photo, in a test or anywhere
 * committed).
 */

export interface WorldTenant {
  readonly tenantId: string;
  readonly accountId: string | null;
  readonly state: SubscriptionState;
  readonly pack: string | null;
  readonly business: string;
}

export interface PhotoWorld {
  readonly state: PhotoState;
  readonly tables: PhotoTables;
  /** Slice B: approve, reject and the site_photos action log, over the same state. */
  readonly review: ReviewTables;
  readonly tenant: TenantFacts;
  readonly tenants: Map<string, WorldTenant>;
  readonly bytes: FakeOwnerBytesStore;
  /** Wraps the store so a test can count or fail puts. */
  bytesStore: OwnerBytesStore;
  now: Date;
  deps(): UploadDeps;
}

export const TENANT_A = "a1111111-1111-4111-8111-111111111111";
export const TENANT_B = "b2222222-2222-4222-8222-222222222222";
export const ACCOUNT_A = "acct_aaaaaaaaaaaaaaaaaaaaaaaa";
export const ACCOUNT_B = "acct_bbbbbbbbbbbbbbbbbbbbbbbb";

export function photoWorld(options: { now?: Date } = {}): PhotoWorld {
  const state = emptyPhotoState();
  const tenants = new Map<string, WorldTenant>([
    ["alpha-roofing", { tenantId: TENANT_A, accountId: ACCOUNT_A, state: "active", pack: "trades_replacement", business: "Alpha Roofing" }],
    ["beta-plumbing", { tenantId: TENANT_B, accountId: ACCOUNT_B, state: "claimed", pack: "trades_emergency", business: "Beta Plumbing" }],
  ]);
  const bytes = fakeOwnerBytesStore();

  const world: PhotoWorld = {
    state,
    tenants,
    bytes,
    bytesStore: bytes,
    now: options.now ?? new Date("2026-09-25T12:00:00.000Z"),
    tables: undefined as unknown as PhotoTables,
    review: undefined as unknown as ReviewTables,
    tenant: {
      async exists(slug) {
        return tenants.has(slug);
      },
      async subscription(slug) {
        const t = tenants.get(slug);
        return { state: t?.state ?? "none", accountId: t?.accountId ?? null };
      },
      async pack(slug) {
        return tenants.get(slug)?.pack ?? null;
      },
      async businessName(slug) {
        return tenants.get(slug)?.business ?? null;
      },
    },
    deps() {
      return { tables: world.tables, tenant: world.tenant, bytes: () => world.bytesStore, now: () => world.now };
    },
  };

  const access: PhotoStateAccess = {
    async read(fn) {
      return fn(state);
    },
    async write(fn) {
      const draft = structuredClone(state);
      const result = fn(draft);
      Object.assign(state, draft);
      return result;
    },
  };
  const tenantIdOf = async (slug: string) => tenants.get(slug)?.tenantId ?? null;
  (world as { tables: PhotoTables }).tables = photoTablesOverState(access, tenantIdOf, () => world.now);
  (world as { review: ReviewTables }).review = reviewTablesOverState(access, tenantIdOf);
  return world;
}

/** A fixed random source, so a test knows the token. */
export function fixedRandom(fill: number): (size: number) => Uint8Array {
  return (size) => new Uint8Array(size).fill(fill);
}

// ------------------------------------------------------------------ images

type Sharp = (typeof import("sharp"))["default"];

async function sharpModule(): Promise<Sharp> {
  return (await import("sharp")).default;
}

/** The marker written into the GPS IFD, so a test can search stored bytes for it. */
export const GPS_MARKER = "NL-TEST-DATUM";
export const EXIF_MARKER = "NL-TEST-MAKE";

/** A synthetic JPEG carrying EXIF with a GPS block (U3's input). */
export async function gpsJpeg(width = 1600, height = 1200, shade = 80): Promise<Uint8Array> {
  const sharp = await sharpModule();
  const out = await sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: shade } } })
    .jpeg({ quality: 80 })
    .withExif({
      IFD0: { Make: EXIF_MARKER, ImageDescription: "NL-TEST-DESC" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "40/1 26/1 4600/100",
        GPSLongitudeRef: "W",
        GPSLongitude: "79/1 58/1 5600/100",
        GPSMapDatum: GPS_MARKER,
      },
    })
    .toBuffer();
  return new Uint8Array(out);
}

/** A plain synthetic image in the given format. `shade` varies the pixels so two images hash apart. */
export async function syntheticImage(format: "jpeg" | "png" | "webp", width = 1200, height = 900, shade = 100): Promise<Uint8Array> {
  const sharp = await sharpModule();
  const base = sharp({ create: { width, height, channels: 3, background: { r: shade, g: 110, b: 140 } } });
  const out = format === "jpeg" ? await base.jpeg().toBuffer() : format === "png" ? await base.png().toBuffer() : await base.webp().toBuffer();
  return new Uint8Array(out);
}

// ---------------------------------------------------------------- requests

export const CONTROL_HOST = "localhost:3000";

export function linkRequest(
  token: string,
  init: { method?: string; query?: string; host?: string; body?: BodyInit; headers?: Record<string, string> } = {},
): Request {
  const url = `http://${init.host ?? CONTROL_HOST}/control/u/${token}${init.query ?? ""}`;
  const headers = new Headers({ host: init.host ?? CONTROL_HOST, ...(init.headers ?? {}) });
  return new Request(url, { method: init.method ?? "GET", headers, ...(init.body !== undefined ? { body: init.body } : {}) });
}

export type MultipartField = { name: string; value: string } | { name: string; bytes: Uint8Array; fileName: string; type: string };

/**
 * A multipart/form-data body serialized to bytes up front, the way a browser
 * puts it on the wire. A Request built from a FormData object gets a body
 * stream that undici (Node 24) fills from a detached loop that ignores
 * cancellation: when the handler stops reading at the size cap and cancels,
 * that loop enqueues into the closed stream and throws an unhandled
 * ERR_INVALID_STATE. Real posts arrive as network bytes, so tests send bytes.
 */
export function multipartBody(fields: readonly MultipartField[]): { body: Uint8Array<ArrayBuffer>; contentType: string } {
  const boundary = "----northlight-test-boundary-7f3a9c";
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const field of fields) {
    if ("value" in field) {
      parts.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`));
    } else {
      parts.push(
        enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"; filename="${field.fileName}"\r\nContent-Type: ${field.type}\r\n\r\n`),
        field.bytes,
        enc.encode("\r\n"),
      );
    }
  }
  parts.push(enc.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.byteLength;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** A form post for one slot, from fields serialized by `multipartBody`. */
export function multipartPost(token: string, slot: string, fields: readonly MultipartField[], host?: string): Request {
  const { body, contentType } = multipartBody(fields);
  return linkRequest(token, {
    method: "POST",
    query: `?step=photo&slot=${encodeURIComponent(slot)}`,
    body,
    headers: { "content-type": contentType },
    ...(host ? { host } : {}),
  });
}

/** The plain form's post for one slot: one file in `photo`, as a browser sends it. */
export function formPost(token: string, slot: string, bytes: Uint8Array, fileName = "IMG_0001.JPG", host?: string): Request {
  return multipartPost(token, slot, [{ name: "photo", bytes, fileName, type: "image/jpeg" }], host);
}

/** The JavaScript path's post: the image as the raw body, with its retry key. */
export function rawPost(token: string, slot: string, bytes: Uint8Array, uploadId = "upload-0001"): Request {
  return linkRequest(token, {
    method: "POST",
    query: `?step=photo&slot=${encodeURIComponent(slot)}`,
    body: new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }),
    headers: { "content-type": "image/jpeg", "x-upload-id": uploadId },
  });
}

export function stepPost(token: string, step: "agree" | "done", query = ""): Request {
  return linkRequest(token, { method: "POST", query: `?step=${step}${query}` });
}

// ---------------------------------------------------------------- slice B

let nextShade = 3;

/**
 * Owner photos sent through a real link, the way an owner sends them: mint,
 * open, Agree (the site_photos grant), then one synthetic photo per slot
 * through `acceptPhoto` and the fake owner store's re-encode. Returns the
 * media id per slot and the grant they were sent under. Synthetic images
 * only (the INV-14 ruling's proof rule).
 */
export async function sendOwnerPhotos(
  world: PhotoWorld,
  slug: string,
  slots: readonly string[],
  size: { width: number; height: number } = { width: 1600, height: 1000 },
): Promise<{ ids: Record<string, string>; grantId: string }> {
  const { mintPhotoLink } = await import("./link");
  const { acceptPhoto, agree, openLink } = await import("./upload");
  const deps = world.deps();
  const minted = await mintPhotoLink(slug, { tables: world.tables, tenant: world.tenant, now: () => world.now });
  if (minted.kind !== "minted") throw new Error(`mint refused: ${minted.kind}`);
  const opened = await openLink(minted.token, deps);
  if (!opened) throw new Error("the minted link did not open");
  const link = await agree(opened, deps);
  const ids: Record<string, string> = {};
  for (const slot of slots) {
    // A new shade per photo, across calls, so no two sends hash alike.
    nextShade = (nextShade + 7) % 250;
    const bytes = await syntheticImage("jpeg", size.width, size.height, nextShade);
    const current = await openLink(minted.token, deps);
    const outcome = await acceptPhoto(current ?? link, slot, async () => ({ kind: "file", bytes, clientUploadId: null }), deps);
    if (outcome.kind !== "sent") throw new Error(`photo for ${slot} not accepted: ${outcome.kind}`);
    ids[slot] = outcome.media.id;
  }
  const grantId = (await openLink(minted.token, deps))?.request.consentGrantId ?? link.request.consentGrantId;
  if (!grantId) throw new Error("no grant recorded");
  return { ids, grantId };
}
