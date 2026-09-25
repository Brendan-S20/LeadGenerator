/**
 * The ADR-0019 decision 3 boundary and INV-29 S8, through the keyless fake
 * store (the live store runs the same `renderStockRenditions`; see
 * `supabase.test.ts` for the byte-for-byte parity check).
 *
 * S8's proof is the first test: every stored rendition is decoded back from
 * its own bytes and its XMP must name the photographer and the Pexels page
 * from the record passed in, while everything the file itself carried is
 * gone.
 */

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { StorageError } from "./errors";
import { fakeStockBytesStore } from "./memory";
import { stockVariantPaths } from "./paths";
import { readStockMetadata, STOCK_MAX_INPUT_PIXELS, stockCreditXmp } from "./reencode";
import type { StockBytesContentType, StockCredit } from "./types";

const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const PATH = `stock-photos/${ID}/source.jpg`;
const CREDIT: StockCredit = { photographerName: "José O'Brien & <Sons>", pageUrl: "https://www.pexels.com/photo/storm-over-a-field-2014422/" };
const PAYLOAD = "<script>alert('planted')</script>";
const UPLOADER_XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
  "<dc:creator><rdf:Seq><rdf:li>Uploader Supplied Name</rdf:li></rdf:Seq></dc:creator>" +
  "<dc:source>https://uploader.example/elsewhere</dc:source></rdf:Description></rdf:RDF></x:xmpmeta>";

const SLOW = 60_000;

/** A two-tone test photo, so the encoders have edges to work on. */
async function photo(width = 2000, height = 1300, format: "jpeg" | "png" | "webp" = "jpeg"): Promise<Buffer> {
  const inset = await sharp({ create: { width: Math.round(width / 3), height: Math.round(height / 3), channels: 3, background: { r: 210, g: 170, b: 80 } } })
    .png()
    .toBuffer();
  const base = sharp({ create: { width, height, channels: 3, background: { r: 50, g: 80, b: 130 } } }).composite([{ input: inset, left: 40, top: 40 }]);
  const encoded = format === "jpeg" ? base.jpeg({ quality: 90 }) : format === "png" ? base.png() : base.webp({ quality: 90 });
  return encoded.toBuffer();
}

/** A photo carrying everything an uploader could plant: EXIF with GPS, XMP, an ICC profile and a trailing payload. */
async function hostilePhoto(): Promise<Buffer> {
  const clean = await photo();
  const tagged = await sharp(clean)
    .withExif({ IFD0: { Artist: "Uploader Artist", Copyright: "Uploader Copyright" }, IFD3: { GPSLatitudeRef: "N", GPSLongitudeRef: "W" } })
    .withXmp(UPLOADER_XMP)
    .withIccProfile("p3")
    .jpeg({ quality: 90 })
    .toBuffer();
  const meta = await sharp(tagged).metadata();
  // The fixture really does carry what the boundary must strip.
  expect(meta.exif?.length ?? 0).toBeGreaterThan(0);
  expect(meta.xmp?.length ?? 0).toBeGreaterThan(0);
  expect(meta.icc?.length ?? 0).toBeGreaterThan(0);
  return Buffer.concat([tagged, Buffer.from(PAYLOAD)]);
}

async function refusal(run: () => Promise<unknown>, kind: StorageError["kind"]): Promise<StorageError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).kind).toBe(kind);
  return error as StorageError;
}

describe("INV-29 S8: the credit is written into every rendition, from our record, and read back from the bytes", () => {
  it(
    "stores six variants and the master; each decodes to its size and names the photographer and the Pexels page",
    async () => {
      const store = fakeStockBytesStore();
      await store.put({ storagePath: PATH, bytes: await hostilePhoto(), contentType: "image/jpeg", credit: CREDIT });

      const expected = [...stockVariantPaths(PATH).map((v) => v.path), PATH];
      expect([...store.objects.keys()]).toEqual(expected);

      for (const [path, object] of store.objects) {
        const meta = await readStockMetadata(object.bytes);
        expect(meta.photographerName, path).toBe(CREDIT.photographerName);
        expect(meta.pageUrl, path).toBe(CREDIT.pageUrl);
        expect(meta.webStatement, path).toBe(CREDIT.pageUrl);
        const variant = stockVariantPaths(PATH).find((v) => v.path === path);
        if (variant) {
          expect(meta.width, path).toBe(variant.width);
          expect(meta.format, path).toBe(variant.format === "avif" ? "heif" : "webp");
          expect(object.contentType, path).toBe(`image/${variant.format}`);
        } else {
          expect(meta.format).toBe("jpeg");
          expect(meta.width).toBe(2000);
          expect(object.contentType).toBe("image/jpeg");
        }
      }
    },
    SLOW,
  );

  it(
    "copies nothing the file carried: no EXIF, GPS, ICC, IPTC, uploader XMP or trailing payload survives",
    async () => {
      const store = fakeStockBytesStore();
      await store.put({ storagePath: PATH, bytes: await hostilePhoto(), contentType: "image/jpeg", credit: CREDIT });
      for (const [path, object] of store.objects) {
        const meta = await readStockMetadata(object.bytes);
        expect(meta.hasExif, path).toBe(false);
        expect(meta.hasIcc, path).toBe(false);
        expect(meta.hasIptc, path).toBe(false);
        const text = Buffer.from(object.bytes).toString("latin1");
        for (const planted of ["Uploader", "uploader.example", "planted", "<script>"]) expect(text, `${path} ${planted}`).not.toContain(planted);
      }
    },
    SLOW,
  );

  it("escapes the credit into the packet, so a name cannot break out of its element", () => {
    const xmp = stockCreditXmp({ photographerName: "A</rdf:li><dc:rights>x</dc:rights>", pageUrl: "https://www.pexels.com/photo/1/?a=1&b=2" });
    expect(xmp).not.toContain("<dc:rights>");
    expect(xmp).toContain("A&lt;/rdf:li&gt;&lt;dc:rights&gt;x&lt;/dc:rights&gt;");
    expect(xmp).toContain("a=1&amp;b=2");
  });

  it(
    "keeps the master in the format its path names: PNG and WebP sources included",
    async () => {
      for (const [format, contentType, ext] of [
        ["png", "image/png", "png"],
        ["webp", "image/webp", "webp"],
      ] as const) {
        const store = fakeStockBytesStore();
        const path = `stock-photos/${ID}/source.${ext}`;
        await store.put({ storagePath: path, bytes: await photo(2000, 1300, format), contentType: contentType as StockBytesContentType, credit: CREDIT });
        const meta = await readStockMetadata(store.get(path)!);
        expect(meta.format).toBe(format);
        expect(meta.photographerName).toBe(CREDIT.photographerName);
      }
    },
    SLOW,
  );

  it(
    "fits the master inside 2560 px and never upscales a variant",
    async () => {
      const store = fakeStockBytesStore();
      await store.put({ storagePath: PATH, bytes: await photo(3200, 2000), contentType: "image/jpeg", credit: CREDIT });
      const master = await readStockMetadata(store.get(PATH)!);
      expect([master.width, master.height]).toEqual([2560, 1600]);
      const widest = await readStockMetadata(store.get(`stock-photos/${ID}/1920.webp`)!);
      expect([widest.width, widest.height]).toEqual([1920, 1200]);
    },
    SLOW,
  );
});

describe("the boundary refuses before it writes anything", () => {
  it("refuses a put whose credit fields are missing or malformed", async () => {
    const store = fakeStockBytesStore();
    const bytes = await photo();
    for (const credit of [
      { photographerName: "", pageUrl: CREDIT.pageUrl },
      { photographerName: "   ", pageUrl: CREDIT.pageUrl },
      { photographerName: "A B", pageUrl: "" },
      { photographerName: "A B", pageUrl: "http://www.pexels.com/photo/1/" },
      { photographerName: "A B", pageUrl: "https://user:pw@www.pexels.com/photo/1/" },
      { photographerName: "A B", pageUrl: "not a url" },
      { photographerName: "A\u0000B", pageUrl: CREDIT.pageUrl },
      { photographerName: "x".repeat(201), pageUrl: CREDIT.pageUrl },
      { pageUrl: CREDIT.pageUrl },
      null,
    ]) {
      const error = await refusal(() => store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: credit as never }), "invalid_request");
      expect(error.message).toContain("credit.");
    }
    expect(store.objects.size).toBe(0);
  });

  it("the page prefix option refuses a page off the licensed provider's site", async () => {
    const store = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
    await refusal(
      () => store.put({ storagePath: PATH, bytes: Buffer.from([0xff, 0xd8, 0xff]), contentType: "image/jpeg", credit: { ...CREDIT, pageUrl: "https://unsplash.com/photos/1" } }),
      "invalid_request",
    );
  });

  it("reaches only stock-photos/<uuid>/source.<ext>, with the extension matching the type", async () => {
    const store = fakeStockBytesStore();
    const bytes = await photo();
    for (const [storagePath, contentType] of [
      [`owner-photos/${ID}/source.jpg`, "image/jpeg"],
      [`stock-photos/${ID}/../owner-photos/x.jpg`, "image/jpeg"],
      [`stock-photos/acme-plumbing/source.jpg`, "image/jpeg"],
      [`stock-photos/${ID.toUpperCase()}/source.jpg`, "image/jpeg"],
      [`stock-photos/${ID}/master.jpg`, "image/jpeg"],
      [`stock-photos/${ID}/1920.webp`, "image/jpeg"],
      [`stock-photos/${ID}/source.png`, "image/jpeg"],
      [PATH, "image/gif"],
    ] as const) {
      await refusal(() => store.put({ storagePath, bytes, contentType: contentType as StockBytesContentType, credit: CREDIT }), "invalid_request");
    }
    expect(store.objects.size).toBe(0);
  });

  it("decides the type by magic bytes: HTML, SVG or a PNG declared as JPEG is refused", async () => {
    const store = fakeStockBytesStore();
    for (const bytes of [Buffer.from("<html><body>hi</body></html>"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), await photo(2000, 1300, "png")]) {
      await refusal(() => store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: CREDIT }), "unsupported_image");
    }
    await refusal(() => store.put({ storagePath: PATH, bytes: new Uint8Array(0), contentType: "image/jpeg", credit: CREDIT }), "invalid_request");
    expect(store.objects.size).toBe(0);
  });

  it("refuses a truncated file as undecodable", async () => {
    const store = fakeStockBytesStore();
    const whole = await photo();
    await refusal(() => store.put({ storagePath: PATH, bytes: whole.subarray(0, Math.floor(whole.length / 2)), contentType: "image/jpeg", credit: CREDIT }), "undecodable");
    expect(store.objects.size).toBe(0);
  });

  it("orients before measuring: a landscape file tagged to display portrait is too narrow", async () => {
    const store = fakeStockBytesStore();
    const rotated = await sharp(await photo(2400, 1600)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    await refusal(() => store.put({ storagePath: PATH, bytes: rotated, contentType: "image/jpeg", credit: CREDIT }), "below_floor");
    const narrow = await photo(1600, 1000);
    await refusal(() => store.put({ storagePath: PATH, bytes: narrow, contentType: "image/jpeg", credit: CREDIT }), "below_floor");
    expect(store.objects.size).toBe(0);
  });

  it(
    "refuses over the decode ceiling without decoding it",
    async () => {
      const store = fakeStockBytesStore();
      const width = 8200;
      const height = Math.ceil(STOCK_MAX_INPUT_PIXELS / width) + 10;
      const huge = await sharp({ create: { width, height, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg({ quality: 50 }).toBuffer();
      await refusal(() => store.put({ storagePath: PATH, bytes: huge, contentType: "image/jpeg", credit: CREDIT }), "too_large");
      expect(store.objects.size).toBe(0);
    },
    SLOW,
  );

  it(
    "refuses a photo whose 1280 WebP stays over 150 KB at the lowest quality",
    async () => {
      const store = fakeStockBytesStore();
      const width = 2000;
      const height = 1300;
      const noise = Buffer.alloc(width * height * 3);
      let seed = 42;
      for (let i = 0; i < noise.length; i += 1) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        noise[i] = seed >>> 24;
      }
      const bytes = await sharp(noise, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
      const error = await refusal(() => store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: CREDIT }), "over_budget");
      expect(error.message).toContain("1280.webp");
      expect(store.objects.size).toBe(0);
    },
    SLOW,
  );
});

describe("never overwrite", () => {
  it(
    "a repeat of the same put is a no-op; different bytes at the same path are a conflict and change nothing",
    async () => {
      const store = fakeStockBytesStore();
      const bytes = await photo();
      await store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: CREDIT });
      const before = new Map([...store.objects].map(([k, v]) => [k, Buffer.from(v.bytes).toString("base64")]));
      await store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: CREDIT });
      expect(store.puts).toBe(2);
      expect(store.objects.size).toBe(7);
      const error = await refusal(
        () => store.put({ storagePath: PATH, bytes, contentType: "image/jpeg", credit: { ...CREDIT, photographerName: "Someone Else" } }),
        "conflict",
      );
      expect(error.message).not.toContain("Someone Else");
      for (const [key, value] of store.objects) expect(Buffer.from(value.bytes).toString("base64"), key).toBe(before.get(key));
    },
    SLOW,
  );
});
