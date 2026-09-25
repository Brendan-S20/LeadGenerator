import { describe, expect, it } from "vitest";
import { objectKey, parseStockStoragePath, parseStockVariantPath, stockVariantPath, stockVariantPaths, STOCK_PHOTOS_BUCKET } from "./paths";

const ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

describe("stock object paths", () => {
  it("a master path is stock-photos/<lowercase uuid>/source.<jpg|png|webp> and nothing else", () => {
    expect(parseStockStoragePath(`stock-photos/${ID}/source.jpg`)).toEqual({ id: ID, extension: "jpg" });
    for (const path of [
      `owner-photos/${ID}/source.jpg`,
      `stock-photos/${ID}/source.gif`,
      `stock-photos/${ID}/1920.webp`,
      `stock-photos/${ID.toUpperCase()}/source.jpg`,
      `stock-photos/acme-plumbing/source.jpg`,
      `/stock-photos/${ID}/source.jpg`,
      `stock-photos/${ID}/source.jpg/../x`,
      `stock-photos/${ID}/source.jpg\n`,
    ]) {
      expect(parseStockStoragePath(path), path).toBeNull();
    }
  });

  it("variants derive from the master path: <width>.<format>, the renderer's /_media file names", () => {
    const master = `stock-photos/${ID}/source.jpg`;
    expect(stockVariantPath(master, 1280, "webp")).toBe(`stock-photos/${ID}/1280.webp`);
    expect(stockVariantPaths(master).map((v) => v.path.slice(STOCK_PHOTOS_BUCKET.length + ID.length + 2))).toEqual([
      "640.avif",
      "640.webp",
      "1280.avif",
      "1280.webp",
      "1920.avif",
      "1920.webp",
    ]);
    expect(stockVariantPath(`owner-photos/${ID}/source.jpg`, 640, "avif")).toBeNull();
    expect(stockVariantPaths("anything")).toEqual([]);
    expect(objectKey(`stock-photos/${ID}/640.avif`)).toBe(`${ID}/640.avif`);
  });

  it("a variant path is stock-photos/<lowercase uuid>/<640|1280|1920>.<avif|webp>; the master and everything else are not", () => {
    expect(parseStockVariantPath(`stock-photos/${ID}/1280.webp`)).toEqual({ id: ID, width: 1280, format: "webp" });
    expect(parseStockVariantPath(`stock-photos/${ID}/640.avif`)).toEqual({ id: ID, width: 640, format: "avif" });
    for (const path of [
      `stock-photos/${ID}/source.jpg`,
      `stock-photos/${ID}/800.webp`,
      `stock-photos/${ID}/1280.jpg`,
      `stock-photos/${ID}/1280.WEBP`,
      `owner-photos/${ID}/1280.webp`,
      `stock-photos/${ID.toUpperCase()}/1280.webp`,
      `stock-photos/${ID}/../${ID}/1280.webp`,
      `/stock-photos/${ID}/1280.webp`,
      `stock-photos/${ID}/1280.webp\n`,
    ]) {
      expect(parseStockVariantPath(path), path).toBeNull();
    }
    // Every path the store writes as a variant is one the parser reads back.
    for (const v of stockVariantPaths(`stock-photos/${ID}/source.png`)) {
      expect(parseStockVariantPath(v.path)).toEqual({ id: ID, width: v.width, format: v.format });
    }
  });
});
