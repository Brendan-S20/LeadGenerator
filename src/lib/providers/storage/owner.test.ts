/**
 * The owner photo boundary (ADR-0019 decisions 3 and 7), through the keyless
 * fake. The live store runs the same `renderOwnerMaster` and
 * `renderOwnerVariants`; `owner-supabase.test.ts` checks it stores exactly
 * the fake's bytes.
 *
 * The order proofs count every call into the image codec: `sharp` is wrapped
 * (transparently) so a test can show a refusal happened before any decoder
 * ran, or before the pixel decode.
 */

import { crc32, deflateSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const codec = vi.hoisted(() => ({ armed: false, calls: 0 }));

vi.mock("sharp", async (importOriginal) => {
  const real = ((await importOriginal()) as { default: (...args: unknown[]) => unknown }).default;
  const wrapped = Object.assign((...args: unknown[]) => {
    if (codec.armed) codec.calls += 1;
    return real(...args);
  }, real);
  return { default: wrapped };
});

import sharp from "sharp";
import { StorageError, type RefusedImageFormat } from "./errors";
import { fakeOwnerBytesStore } from "./owner-memory";
import { OWNER_MAX_INPUT_BYTES, OWNER_MIN_SHORT_EDGE, sniffOwnerImage } from "./owner-reencode";
import { ownerMasterPath, ownerVariantPath } from "./paths";

const TENANT = "0e1f2a3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b";
const OTHER_TENANT = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
const MEDIA = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const MEDIA_2 = "6c1b8d2f-3e4a-4b6c-9d7e-8f9a0b1c2d3e";
const SLOW = 60_000;

const PLANTED = ["Owner Street 12", "GPS", "planted", "<script>", "Uploader", "uploader.example", "SerialNo"];
const UPLOADER_XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
  "<dc:creator><rdf:Seq><rdf:li>Uploader Owner Street 12</rdf:li></rdf:Seq></dc:creator>" +
  "<dc:source>https://uploader.example/home</dc:source></rdf:Description></rdf:RDF></x:xmpmeta>";

beforeEach(() => {
  codec.armed = false;
  codec.calls = 0;
});

/** Counts codec calls made by `run` only. */
async function counting<T>(run: () => Promise<T>): Promise<{ result: T | StorageError; calls: number }> {
  codec.calls = 0;
  codec.armed = true;
  try {
    const result = await run().catch((e: unknown) => {
      if (e instanceof StorageError) return e;
      throw e;
    });
    return { result, calls: codec.calls };
  } finally {
    codec.armed = false;
  }
}

function expectRefusal(value: unknown, kind: StorageError["kind"]): StorageError {
  expect(value).toBeInstanceOf(StorageError);
  expect((value as StorageError).kind).toBe(kind);
  expect((value as StorageError).scope).toBe("owner");
  return value as StorageError;
}

/** A two-tone test photo, so the encoders have edges to work on. */
async function photo(width = 2000, height = 1300, format: "jpeg" | "png" | "webp" = "jpeg", tone = 130): Promise<Buffer> {
  const inset = await sharp({ create: { width: Math.round(width / 3), height: Math.round(height / 3), channels: 3, background: { r: 210, g: 170, b: 80 } } })
    .png()
    .toBuffer();
  const base = sharp({ create: { width, height, channels: 3, background: { r: 50, g: 80, b: tone } } }).composite([{ input: inset, left: 40, top: 40 }]);
  const encoded = format === "jpeg" ? base.jpeg({ quality: 90 }) : format === "png" ? base.png() : base.webp({ quality: 90 });
  return encoded.toBuffer();
}

/** A JPEG COM segment spliced in right after SOI, which sharp cannot write itself. */
function withJpegComment(jpeg: Buffer, text: string): Buffer {
  const body = Buffer.from(text, "latin1");
  const len = body.length + 2;
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xfe, len >> 8, len & 0xff]), body, jpeg.subarray(2)]);
}

/** Everything an uploader could plant, per format: EXIF with GPS and a camera serial, XMP, an ICC profile, and a trailing payload. */
async function hostile(format: "jpeg" | "png" | "webp"): Promise<Buffer> {
  const clean = await photo(2000, 1300, format);
  const tagged = sharp(clean)
    .withExif({
      IFD0: { Artist: "Uploader Owner Street 12", Copyright: "planted", ImageDescription: "planted <script>" },
      IFD2: { BodySerialNumber: "SerialNo 12345" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "45/1 30/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "122/1 40/1 0/1" },
    })
    .withXmp(UPLOADER_XMP)
    .withIccProfile("p3");
  let bytes: Buffer<ArrayBufferLike> = format === "jpeg" ? await tagged.jpeg({ quality: 90 }).toBuffer() : format === "png" ? await tagged.png().toBuffer() : await tagged.webp({ quality: 90 }).toBuffer();
  const meta = await sharp(bytes).metadata();
  // The fixture really carries what the boundary must strip.
  expect(meta.exif?.length ?? 0, format).toBeGreaterThan(0);
  expect(meta.xmp?.length ?? 0, format).toBeGreaterThan(0);
  expect(meta.icc?.length ?? 0, format).toBeGreaterThan(0);
  if (format === "jpeg") bytes = withJpegComment(bytes, "planted comment Owner Street 12");
  return Buffer.concat([bytes, Buffer.from("<script>alert('planted')</script>")]);
}

/** A PNG whose header claims `width` by `height` over a 16-byte image body. Valid CRCs, so the header parses; the pixels do not. */
function pngHeaderOnly(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(16))), chunk("IEND", Buffer.alloc(0))]);
}

/** JPEG segment markers between SOI and SOS, and whether anything follows EOI. */
function jpegSegments(bytes: Uint8Array): { markers: number[]; app0: string[]; trailing: number } {
  const markers: number[] = [];
  const app0: string[] = [];
  let i = 2;
  while (i + 4 <= bytes.length) {
    expect(bytes[i]).toBe(0xff);
    const marker = bytes[i + 1]!;
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    markers.push(marker);
    if (marker === 0xe0) app0.push(Buffer.from(bytes.subarray(i + 4, i + 9)).toString("latin1"));
    if (marker === 0xda) break;
    i += 2 + len;
  }
  let end = bytes.length;
  while (end >= 2 && !(bytes[end - 2] === 0xff && bytes[end - 1] === 0xd9)) end -= 1;
  return { markers, app0, trailing: bytes.length - end };
}

/** RIFF chunk ids of a WebP. */
function webpChunks(bytes: Uint8Array): string[] {
  const out: string[] = [];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const id = Buffer.from(bytes.subarray(i, i + 4)).toString("latin1");
    const size = bytes[i + 4]! | (bytes[i + 5]! << 8) | (bytes[i + 6]! << 16) | (bytes[i + 7]! << 24);
    out.push(id);
    i += 8 + size + (size % 2);
  }
  return out;
}

async function expectNoMetadata(bytes: Uint8Array, label: string): Promise<void> {
  const meta = await sharp(bytes).metadata();
  expect(meta.exif, label).toBeUndefined();
  expect(meta.xmp, label).toBeUndefined();
  expect(meta.icc, label).toBeUndefined();
  expect(meta.iptc, label).toBeUndefined();
  expect(meta.comments ?? [], label).toEqual([]);
  const text = Buffer.from(bytes).toString("latin1");
  for (const planted of PLANTED) expect(text, `${label} ${planted}`).not.toContain(planted);
  for (const block of ["Exif\u0000", "http://ns.adobe.com/xap", "ICC_PROFILE", "Photoshop 3.0"]) expect(text, `${label} ${block}`).not.toContain(block);
}

// ------------------------------------------------------------ the order

describe("ADR-0019 decision 3: the boundary's fixed order", () => {
  it("malformed ids are refused before the bytes are looked at, whatever the bytes are", async () => {
    const store = fakeOwnerBytesStore();
    const huge = new Uint8Array(OWNER_MAX_INPUT_BYTES + 1);
    for (const [tenantId, mediaId] of [
      ["acme-plumbing", MEDIA],
      [TENANT.toUpperCase(), MEDIA],
      [TENANT, "../x"],
      [TENANT, ""],
      [`${TENANT}/..`, MEDIA],
    ]) {
      const { result, calls } = await counting(() => store.put({ tenantId: tenantId!, mediaId: mediaId!, bytes: huge }));
      expectRefusal(result, "invalid_request");
      expect(calls).toBe(0);
    }
    expect(store.objects.size).toBe(0);
  });

  it("a failed size cap never reaches the magic bytes or the decoder", async () => {
    const store = fakeOwnerBytesStore();
    const over = new Uint8Array(OWNER_MAX_INPUT_BYTES + 1);
    over.set([0xff, 0xd8, 0xff]);
    const heicOver = new Uint8Array(OWNER_MAX_INPUT_BYTES + 1);
    heicOver.set([0, 0, 0, 24, ...Buffer.from("ftypheic")]);
    for (const bytes of [over, heicOver]) {
      const { result, calls } = await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes }));
      const error = expectRefusal(result, "too_large");
      // Size, not the HEIC brand: the cap comes first.
      expect(error.refusedFormat).toBeNull();
      expect(calls).toBe(0);
    }
    expectRefusal((await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: new Uint8Array(0) }))).result, "invalid_request");
    expect(store.objects.size).toBe(0);
  });

  it("refuses HEIC, AVIF, GIF, TIFF, SVG, PDF, BMP and HTML-renamed-.jpg by magic bytes, naming each, with no decoder call", async () => {
    const store = fakeOwnerBytesStore();
    const avif = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#336699" } }).avif().toBuffer();
    const heic = Buffer.from(avif);
    heic.write("heic", 8, "latin1");
    // A generic HEIF major brand whose compatible list says HEIC, as some
    // Android HEIF writers do: a 24-byte ftyp box and no more.
    const mif1 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmif1\u0000\u0000\u0000\u0000mif1heic", "latin1"), Buffer.alloc(64)]);
    const cases: [Uint8Array, RefusedImageFormat][] = [
      // A real AVIF, rewritten to say HEIC: sharp here would decode it (AV1
      // inside), so only the magic-byte step stops it.
      [heic, "heic"],
      [mif1, "heic"],
      [avif, "avif"],
      [await sharp({ create: { width: 800, height: 800, channels: 3, background: "#336699" } }).gif().toBuffer(), "gif"],
      [await sharp({ create: { width: 800, height: 800, channels: 3, background: "#336699" } }).tiff().toBuffer(), "tiff"],
      [Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><script>alert(1)</script></svg>'), "svg"],
      [Buffer.from("﻿  <svg xmlns='http://www.w3.org/2000/svg'/>"), "svg"],
      [Buffer.from("%PDF-1.7\n%planted"), "pdf"],
      [Buffer.concat([Buffer.from("BM"), Buffer.alloc(60)]), "bmp"],
      [Buffer.from("<!doctype html><html><body><script>alert('planted')</script></body></html>"), "unknown"],
      [Buffer.from([0x00, 0x01, 0x02, 0x03]), "unknown"],
    ];
    for (const [bytes, format] of cases) {
      expect(sniffOwnerImage(bytes)).toEqual({ refused: format });
      const { result, calls } = await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes }));
      const error = expectRefusal(result, "unsupported_image");
      expect(error.refusedFormat, format).toBe(format);
      expect(calls, format).toBe(0);
    }
    expect(store.objects.size).toBe(0);
  });

  it("a failed decode never writes: truncated and garbage JPEGs, and a PNG with a broken body", async () => {
    const store = fakeOwnerBytesStore();
    const good = await photo();
    const png = pngHeaderOnly(1200, 900);
    for (const bytes of [
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("not really a jpeg at all")]),
      good.subarray(0, Math.floor(good.length / 2)),
      png,
    ]) {
      const { result } = await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes }));
      expectRefusal(result, "undecodable");
    }
    expect(store.objects.size).toBe(0);
    expect(store.puts).toBe(0);
  });

  it("a 30000 px PNG is refused on its header alone: one codec call, no pixel decode", async () => {
    const store = fakeOwnerBytesStore();
    const { result, calls } = await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: pngHeaderOnly(30_000, 30_000) }));
    expectRefusal(result, "too_large");
    expect(calls).toBe(1);
    expect(store.objects.size).toBe(0);
  });

  it(`a short edge under ${OWNER_MIN_SHORT_EDGE} px is below_floor on the header, and a panorama that fits under it is refused after the fit`, async () => {
    const store = fakeOwnerBytesStore();
    const small = await photo(1200, OWNER_MIN_SHORT_EDGE - 1);
    const first = await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: small }));
    expectRefusal(first.result, "below_floor");
    expect(first.calls).toBe(1);

    // 4000 by 1000 fits to 2560 by 640.
    const pano = await counting(async () => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo(4000, 1000) }));
    expectRefusal(pano.result, "below_floor");
    expect(store.objects.size).toBe(0);

    const exact = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo(1100, OWNER_MIN_SHORT_EDGE) });
    expect(exact.height).toBe(OWNER_MIN_SHORT_EDGE);
  });

  it("an animated WebP is not a photo", async () => {
    const store = fakeOwnerBytesStore();
    const frame = (background: string) => sharp({ create: { width: 800, height: 800, channels: 3, background } }).png().toBuffer();
    const animated = await sharp([await frame("#336699"), await frame("#993366")], { join: { animated: true } })
      .webp({ loop: 0 })
      .toBuffer();
    expect((await sharp(animated).metadata()).pages).toBe(2);
    expectRefusal((await counting(() => store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: animated }))).result, "unsupported_image");
    expect(store.objects.size).toBe(0);
  });
});

// ------------------------------------------------------ what is stored

describe("the master: re-encoded from pixels, every byte of metadata gone, nothing written back in", () => {
  it(
    "JPEG, PNG and WebP uploads carrying EXIF, GPS, a serial, XMP, ICC, a comment and a trailing payload store a bare JPEG",
    async () => {
      for (const format of ["jpeg", "png", "webp"] as const) {
        const store = fakeOwnerBytesStore();
        const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await hostile(format) });
        expect(stored).toMatchObject({ storagePath: ownerMasterPath(TENANT, MEDIA), contentType: "image/jpeg", width: 2000, height: 1300 });
        expect([...store.objects.keys()]).toEqual([`owner-photos/${TENANT}/${MEDIA}/master.jpg`]);

        const master = store.get(stored.storagePath)!;
        expect(stored.byteLength).toBe(master.length);
        expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);
        await expectNoMetadata(master, format);
        // Read back segment by segment: JFIF's APP0 and the image's own
        // tables only. No APP1 (EXIF, XMP), APP2 (ICC), APP13 (IPTC), no
        // COM, and nothing after EOI.
        const { markers, app0, trailing } = jpegSegments(master);
        expect(markers.filter((m) => (m >= 0xe1 && m <= 0xef) || m === 0xfe), format).toEqual([]);
        expect(app0.every((id) => id === "JFIF\u0000")).toBe(true);
        expect(trailing, format).toBe(0);
      }
    },
    SLOW,
  );

  it("orientation is applied to the pixels, and the tag that asked for it is gone", async () => {
    const store = fakeOwnerBytesStore();
    const sideways = await sharp(await photo(1600, 1000)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect((await sharp(sideways).metadata()).orientation).toBe(6);
    const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: sideways });
    expect([stored.width, stored.height]).toEqual([1000, 1600]);
    const meta = await sharp(store.get(stored.storagePath)!).metadata();
    expect(meta.orientation).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([1000, 1600]);
  });

  it("fits inside 2560 px and never enlarges", async () => {
    const store = fakeOwnerBytesStore();
    const big = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo(4032, 3024) });
    expect([big.width, big.height]).toEqual([2560, 1920]);
    const small = await store.put({ tenantId: TENANT, mediaId: MEDIA_2, bytes: await photo(1000, 800) });
    expect([small.width, small.height]).toEqual([1000, 800]);
  });

  it("a put lands under its own tenant only: tenant A's photo is never written under B", async () => {
    const store = fakeOwnerBytesStore();
    await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo() });
    await store.put({ tenantId: OTHER_TENANT, mediaId: MEDIA_2, bytes: await photo() });
    expect([...store.objects.keys()]).toEqual([`owner-photos/${TENANT}/${MEDIA}/master.jpg`, `owner-photos/${OTHER_TENANT}/${MEDIA_2}/master.jpg`]);
  });
});

describe("never overwrite", () => {
  it(
    "the same upload again under the same media id is a repeat and passes with the same result; a different photo is conflict and changes nothing",
    async () => {
      const store = fakeOwnerBytesStore();
      const bytes = await photo();
      const first = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes });
      const again = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: Buffer.from(bytes) });
      expect(again).toEqual(first);
      expect(store.objects.size).toBe(1);

      const before = store.get(first.storagePath)!;
      const other = await photo(2000, 1300, "jpeg", 200);
      expectRefusal(await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: other }).catch((e: unknown) => e), "conflict");
      expect(Buffer.from(store.get(first.storagePath)!).equals(Buffer.from(before))).toBe(true);
      expect(store.puts).toBe(2);
    },
    SLOW,
  );
});

// ------------------------------------------------------------ variants

describe("variants at approval, and read for the serving route", () => {
  it(
    "writes 640, 1280 and 1920 AVIF and WebP from the stored master, each bare of metadata, and read returns them typed from the path",
    async () => {
      const store = fakeOwnerBytesStore();
      const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await hostile("jpeg") });
      const written = await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA });
      expect(written.widths).toEqual([640, 1280, 1920]);
      const files = ["640.avif", "640.webp", "1280.avif", "1280.webp", "1920.avif", "1920.webp"];
      expect(written.paths).toEqual(files.map((f) => `owner-photos/${TENANT}/${MEDIA}/${f}`));
      expect([...store.objects.keys()]).toEqual([stored.storagePath, ...written.paths]);

      for (const path of written.paths) {
        const got = await store.read({ tenantId: TENANT, path });
        const format = path.endsWith(".avif") ? "avif" : "webp";
        expect(got?.contentType, path).toBe(`image/${format}`);
        const meta = await sharp(got!.bytes).metadata();
        expect(meta.width, path).toBe(Number(path.split("/").at(-1)!.split(".")[0]));
        expect(meta.format, path).toBe(format === "avif" ? "heif" : "webp");
        await expectNoMetadata(got!.bytes, path);
        if (format === "webp") expect(webpChunks(got!.bytes).filter((c) => ["EXIF", "XMP ", "ICCP"].includes(c)), path).toEqual([]);
      }

      // Idempotent: a second approval run finds identical bytes and passes.
      expect(await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA })).toEqual(written);
      expect(store.objects.size).toBe(7);
    },
    SLOW,
  );

  it("a master narrower than a variant width gets no upscaled variant, and read of the missing width is null", async () => {
    const store = fakeOwnerBytesStore();
    const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo(900, 1200) });
    const written = await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA });
    expect(written.widths).toEqual([640]);
    expect(await store.read({ tenantId: TENANT, path: ownerVariantPath(stored.storagePath, 1280, "webp")! })).toBeNull();
    expect((await store.read({ tenantId: TENANT, path: ownerVariantPath(stored.storagePath, 640, "webp")! }))?.contentType).toBe("image/webp");
  });

  it("writeVariants before any put is not_found", async () => {
    const store = fakeOwnerBytesStore();
    expectRefusal(await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA }).catch((e: unknown) => e), "not_found");
  });

  it("read refuses the master, another tenant's path and anything outside the bucket", async () => {
    const store = fakeOwnerBytesStore();
    const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo() });
    await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA });
    const variant = ownerVariantPath(stored.storagePath, 1280, "webp")!;
    for (const [tenantId, path] of [
      [TENANT, stored.storagePath],
      [OTHER_TENANT, variant],
      [TENANT, `stock-photos/${MEDIA}/1280.webp`],
      [TENANT, `owner-photos/${TENANT}/${MEDIA}/1280.png`],
      [TENANT, `owner-photos/${TENANT}/${MEDIA}/../1280.webp`],
      [TENANT, ""],
    ]) {
      expectRefusal(await store.read({ tenantId: tenantId!, path: path! }).catch((e: unknown) => e), "invalid_request");
    }
  }, SLOW);

  it("remove deletes the master and every variant of one media id, and nothing else", async () => {
    const store = fakeOwnerBytesStore();
    await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo() });
    await store.writeVariants({ tenantId: TENANT, mediaId: MEDIA });
    await store.put({ tenantId: TENANT, mediaId: MEDIA_2, bytes: await photo(1000, 800) });
    await store.remove({ tenantId: TENANT, mediaId: MEDIA });
    expect([...store.objects.keys()]).toEqual([`owner-photos/${TENANT}/${MEDIA_2}/master.jpg`]);
    // Absent objects are not an error.
    await store.remove({ tenantId: TENANT, mediaId: MEDIA });
    expectRefusal(await store.remove({ tenantId: "acme", mediaId: MEDIA }).catch((e: unknown) => e), "invalid_request");
  }, SLOW);
});

describe("the review thumbnail: the master downscaled in memory, nothing written", () => {
  it(
    "a pending photo (no variants yet) gives a WebP at most 320 px wide, bare of metadata, and the store holds only its master",
    async () => {
      const store = fakeOwnerBytesStore();
      const stored = await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await hostile("jpeg") });
      const before = [...store.objects.entries()].map(([k, v]) => [k, Buffer.from(v.bytes).toString("base64")]);
      const thumb = await store.readThumbnail({ tenantId: TENANT, mediaId: MEDIA });
      expect(thumb?.contentType).toBe("image/webp");
      const meta = await sharp(thumb!.bytes).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(320);
      expect(meta.height).toBe(Math.round((320 * stored.height) / stored.width));
      await expectNoMetadata(thumb!.bytes, "thumbnail");
      expect(webpChunks(thumb!.bytes).filter((c) => ["EXIF", "XMP ", "ICCP"].includes(c))).toEqual([]);
      // Nothing written: the same one object, byte for byte.
      expect([...store.objects.entries()].map(([k, v]) => [k, Buffer.from(v.bytes).toString("base64")])).toEqual(before);
    },
    SLOW,
  );

  it("a portrait master at the 720 px floor comes down to 320 wide as well", async () => {
    // The 720 px short-edge floor means no stored master is narrower than 320, so there is nothing to upscale.
    const store = fakeOwnerBytesStore();
    await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo(720, 1600) });
    const thumb = await store.readThumbnail({ tenantId: TENANT, mediaId: MEDIA });
    expect((await sharp(thumb!.bytes).metadata()).width).toBe(320);
  });

  it("is null with no master, never reaches another tenant's master, and refuses a ref that is not two lowercase uuids", async () => {
    const store = fakeOwnerBytesStore();
    expect(await store.readThumbnail({ tenantId: TENANT, mediaId: MEDIA })).toBeNull();
    await store.put({ tenantId: TENANT, mediaId: MEDIA, bytes: await photo() });
    expect(await store.readThumbnail({ tenantId: OTHER_TENANT, mediaId: MEDIA })).toBeNull();
    for (const ref of [
      { tenantId: "acme-roofing", mediaId: MEDIA },
      { tenantId: TENANT, mediaId: MEDIA.toUpperCase() },
      { tenantId: TENANT, mediaId: "../master" },
    ]) {
      expectRefusal(await store.readThumbnail(ref).catch((e: unknown) => e), "invalid_request");
    }
  });
});

