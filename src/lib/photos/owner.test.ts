import { describe, expect, it } from "vitest";
import { STOCK_VARIANT_WIDTHS as STORAGE_WIDTHS, STOCK_VARIANT_FORMATS as STORAGE_FORMATS } from "@/lib/providers/storage/paths";
import { OWNER_VARIANT_FORMATS, OWNER_VARIANT_WIDTHS, ownerMediaPath, ownerPhotoProblem, type OwnerPhotoRender } from "./owner";

/**
 * The owner photo render input and the renderer's quiet refusal. ADR-0019
 * decisions 5 and 7. A refused photo renders the plate.
 */

const ID = "0b6f4a8e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const set = (format: "avif" | "webp", widths: readonly (640 | 1280 | 1920)[] = [640, 1280, 1920]) =>
  Object.fromEntries(widths.map((w) => [w, ownerMediaPath(ID, w, format)]));

const ok: OwnerPhotoRender = {
  mediaId: ID,
  slot: "crew",
  variants: { avif: set("avif"), webp: set("webp") },
  width: 2400,
  height: 1600,
  alt: "Vandenberg Roofing crew on a job",
};

describe("ownerMediaPath", () => {
  it("is the served /_media shape, the same as stock", () => {
    expect(ownerMediaPath(ID, 640, "avif")).toBe(`/_media/${ID}/640.avif`);
  });

  it("uses the storage provider's widths, so the two cannot drift", () => {
    /* paths.ts names one width and format list for both buckets (ownerVariantWidths filters it). */
    expect([...OWNER_VARIANT_WIDTHS]).toEqual([...STORAGE_WIDTHS]);
    expect([...OWNER_VARIANT_FORMATS]).toEqual([...STORAGE_FORMATS]);
  });
});

describe("ownerPhotoProblem", () => {
  it("accepts a full set and a short set that stops below the master's width", () => {
    expect(ownerPhotoProblem(ok)).toBeNull();
    expect(ownerPhotoProblem(ok, "crew")).toBeNull();
    const short = { ...ok, width: 1600, height: 1200, variants: { avif: set("avif", [640, 1280]), webp: set("webp", [640, 1280]) } };
    expect(ownerPhotoProblem(short)).toBeNull();
  });

  it("refuses a photo keyed under a kind it was not asked for", () => {
    expect(ownerPhotoProblem(ok, "job_before")).toMatch(/keyed as job_before/);
  });

  it("refuses any path that is not /_media/<this media id>/<w>.<fmt> on our origin", () => {
    const bad = [
      "https://cdn.example.com/a.webp",
      `//evil.example/_media/${ID}/640.webp`,
      `/_media/${ID}/640.webp?x=1`,
      `/_media/another-id/640.webp`,
      `/_media/${ID}/640.avif`,
      `/_media/${ID}/1280.webp`,
      `/_media/${ID}/640.webp" onerror="x`,
    ];
    for (const url of bad) {
      const photo = { ...ok, variants: { ...ok.variants, webp: { ...ok.variants.webp, 640: url } } };
      expect(ownerPhotoProblem(photo), url).toMatch(/not \/_media/);
    }
  });

  it("refuses a media id that is not path safe", () => {
    expect(ownerPhotoProblem({ ...ok, mediaId: "../x" })).toMatch(/media id/);
  });

  it("refuses sets that disagree, a missing 640 and an unknown width", () => {
    expect(ownerPhotoProblem({ ...ok, variants: { avif: set("avif", [640]), webp: ok.variants.webp } })).toMatch(/different widths/);
    expect(ownerPhotoProblem({ ...ok, variants: { avif: set("avif", [1280]), webp: set("webp", [1280]) } })).toMatch(/640/);
    const odd = { ...ok, variants: { avif: { ...ok.variants.avif, 800: "/x" }, webp: ok.variants.webp } } as unknown as OwnerPhotoRender;
    expect(ownerPhotoProblem(odd)).toMatch(/unknown width 800/);
  });

  it("refuses an empty alt and a missing intrinsic size", () => {
    expect(ownerPhotoProblem({ ...ok, alt: "   " })).toBe("alt is empty");
    expect(ownerPhotoProblem({ ...ok, width: 0 })).toBe("intrinsic size is missing");
    expect(ownerPhotoProblem({ ...ok, height: Number.NaN })).toBe("intrinsic size is missing");
  });
});
