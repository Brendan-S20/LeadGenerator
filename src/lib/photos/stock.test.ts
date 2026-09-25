import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import { slotsFor } from "./slots";
import {
  STOCK_SAFE_NEIGHBORS,
  STOCK_SLOT_PREFIX,
  stockCreditText,
  stockImageProblem,
  stockSlotId,
  type OwnerPlacement,
  type StockImage,
} from "./stock";

/**
 * INV-29 bound 1 at the type and id level: stock never fills an owner slot.
 * ADR-0020 decision 1.
 */

const set = (base: string) => ({ 640: `${base}-640`, 1280: `${base}-1280`, 1920: `${base}-1920` }) as const;

const image: StockImage = {
  source: "stock",
  kind: "atmosphere",
  mediaId: "m-1",
  positionId: "tr-home-faq",
  width: 1920,
  height: 1097,
  alt: "White clouds in a blue sky.",
  variants: { avif: set("/_media/m-1.avif"), webp: set("/_media/m-1.webp") },
  credit: { photographerName: "Fixture Photographer", pageUrl: "https://www.pexels.com/photo/fixture-0000000/" },
};

describe("stock slot kinds", () => {
  it("no owner slot id in any pack begins with the stock prefix", () => {
    for (const id of PACK_IDS) {
      for (const slot of slotsFor(id)) expect(slot.id.startsWith(STOCK_SLOT_PREFIX)).toBe(false);
    }
  });

  it("names the media slot the 0011 CHECK expects", () => {
    expect(stockSlotId("atmosphere")).toBe("stock:atmosphere");
  });

  it("a stock image does not type as an owner placement", () => {
    // @ts-expect-error a StockImage is not an OwnerPlacement; bound 1 is a type error first.
    const owner: OwnerPlacement = image;
    expect(owner.source).toBe("stock");
  });

  it("the safe neighbour list is the ADR-0020 list and nothing wider", () => {
    expect([...STOCK_SAFE_NEIGHBORS]).toEqual(["services", "process", "faq", "cta"]);
  });
});

describe("stockImageProblem", () => {
  it("accepts root-relative paths on our origin and a Pexels page credit", () => {
    expect(stockImageProblem(image)).toBeNull();
  });

  it("refuses a Pexels CDN URL, a protocol-relative URL and a quote in a path", () => {
    for (const bad of [
      "https://images.pexels.com/photos/1/pexels-photo-1.jpeg",
      "//images.pexels.com/photos/1.jpeg",
      '/_media/a".webp',
    ]) {
      const planted = { ...image, variants: { ...image.variants, webp: { ...image.variants.webp, 1280: bad } } };
      expect(stockImageProblem(planted)).not.toBeNull();
    }
  });

  it("refuses a credit that does not link the photo's Pexels page", () => {
    expect(stockImageProblem({ ...image, credit: { ...image.credit, pageUrl: "https://example.com/p" } })).not.toBeNull();
    expect(stockImageProblem({ ...image, credit: { ...image.credit, photographerName: " " } })).not.toBeNull();
  });

  it("refuses an empty alt", () => {
    expect(stockImageProblem({ ...image, alt: "" })).not.toBeNull();
  });

  it("composes the one credit template", () => {
    expect(stockCreditText(image.credit)).toBe("Photo by Fixture Photographer on Pexels");
  });
});
