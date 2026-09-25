import { describe, expect, it } from "vitest";
import { StockImageRef, StockLibraryPhoto, StockPlacedMedia, parseStockImageRef } from "./stock";

/** The stock boundary schemas. ADR-0020 decision 5; INV-29. */

const set = (base: string) => ({ 640: `${base}/640`, 1280: `${base}/1280`, 1920: `${base}/1920` });
const ref = {
  source: "stock",
  kind: "atmosphere",
  mediaId: "10000000-0000-4000-8000-000000000001",
  positionId: "tr-home-faq",
  width: 1920,
  height: 1280,
  alt: "White clouds in a blue sky.",
  variants: { avif: set("/_media/m.avif"), webp: set("/_media/m.webp") },
  credit: { photographerName: "Fixture Photographer", pageUrl: "https://www.pexels.com/photo/fixture-1/" },
};

describe("StockImageRef", () => {
  it("round-trips a placed image as the renderer's StockImage", () => {
    const image = parseStockImageRef(JSON.parse(JSON.stringify(ref)));
    expect(image.variants.webp[1280]).toBe("/_media/m.webp/1280");
    expect(image.credit.pageUrl).toBe(ref.credit.pageUrl);
  });

  it("refuses an owner slot smuggled onto a stock ref, a non-Pexels credit and a missing variant", () => {
    expect(StockImageRef.safeParse({ ...ref, slotKind: "hero" }).success).toBe(false);
    expect(StockImageRef.safeParse({ ...ref, credit: { ...ref.credit, pageUrl: "https://unsplash.com/photos/1" } }).success).toBe(false);
    expect(StockImageRef.safeParse({ ...ref, variants: { ...ref.variants, avif: { 640: "/a", 1280: "/b" } } }).success).toBe(false);
    expect(StockImageRef.safeParse({ ...ref, source: "owner" }).success).toBe(false);
  });
});

describe("the placement boundary", () => {
  it("parses only approved Pexels library rows", () => {
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      provider: "pexels",
      providerPhotoId: "1000001",
      pack: "trades_replacement",
      subjectId: "cumulus-sky",
      kind: "atmosphere",
      altText: "White clouds in a blue sky.",
      width: 3000,
      height: 2000,
      providerPageUrl: "https://www.pexels.com/photo/fixture-1000001/",
      photographerName: "Fixture Photographer",
      status: "approved",
      reviewedAt: "2026-09-25T12:00:00.000Z",
      reviewedBy: "Fixture Operator",
    };
    expect(StockLibraryPhoto.safeParse(row).success).toBe(true);
    for (const bad of [{ status: "pending" }, { provider: "fake" }, { provider: "unsplash" }, { kind: "backdrop" }, { reviewedBy: "" }]) {
      expect(StockLibraryPhoto.safeParse({ ...row, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("parses only a stock media row stored under the library bucket", () => {
    const media = {
      id: "10000000-0000-4000-8000-000000000001",
      license: "pexels",
      slot: "stock:atmosphere",
      stockPhotoId: "00000000-0000-4000-8000-000000000001",
      storagePath: "stock-photos/00000000-0000-4000-8000-000000000001/source.jpg",
      altText: "White clouds in a blue sky.",
      providerPhotoId: "1000001",
      providerPageUrl: "https://www.pexels.com/photo/fixture-1000001/",
      photographerName: "Fixture Photographer",
      reviewStatus: "approved",
    };
    expect(StockPlacedMedia.safeParse(media).success).toBe(true);
    for (const bad of [{ slot: "hero" }, { license: "owner_upload" }, { storagePath: "owner-photos/x/y.jpg" }, { reviewStatus: "withdrawn" }, { id: "../x" }]) {
      expect(StockPlacedMedia.safeParse({ ...media, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
