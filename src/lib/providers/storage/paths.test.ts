import { describe, expect, it } from "vitest";
import { objectKey, parseStockStoragePath, stockVariantPath, stockVariantPaths, STOCK_PHOTOS_BUCKET } from "./paths";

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
});
