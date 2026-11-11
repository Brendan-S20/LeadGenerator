import { describe, expect, it } from "vitest";
import { hoodieDraft, HOODIE_BASE_CENTS, HOODIE_XL_CENTS } from "@/app/_lib/shop/testing";
import {
  CATALOG_LIMITS,
  gridCombinations,
  isCatalogError,
  memoryCatalogStore,
  validProductDraft,
  variantPriceCents,
  variantSoldOut,
  type CatalogProduct,
  type ProductDraft,
} from "./shop-catalog";
import { defineCatalogIsolationSuite } from "./shop-catalog.isolation";

const ACT = { by: "acct_owner", at: new Date("2026-11-10T12:00:00.000Z") };

function problem(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (isCatalogError(error)) return error.problem;
    throw error;
  }
  throw new Error("expected a refusal");
}

function cell(p: CatalogProduct, size: string, color: string) {
  const s = p.options.find((o) => o.kind === "size" && o.value === size)!;
  const c = p.options.find((o) => o.kind === "color" && o.value === color)!;
  return p.variants.find((v) => v.sizeOptionId === s.id && v.colorOptionId === c.id)!;
}

describe("the hoodie (issue #175 done criteria) in the catalog store", () => {
  it("4 sizes by 3 colors make 12 variants, XL costs more, and two variants carry stock", async () => {
    const store = memoryCatalogStore();
    const hoodie = await store.saveProduct("alpha-apparel", hoodieDraft(), ACT);
    expect(hoodie.options.filter((o) => o.kind === "size").map((o) => o.value)).toEqual(["S", "M", "L", "XL"]);
    expect(hoodie.options.filter((o) => o.kind === "color").map((o) => o.value)).toEqual(["Black", "Heather Gray", "Navy"]);
    expect(hoodie.variants).toHaveLength(12);
    for (const color of ["Black", "Heather Gray", "Navy"]) {
      expect(variantPriceCents(hoodie, cell(hoodie, "XL", color))).toBe(HOODIE_XL_CENTS);
      for (const size of ["S", "M", "L"]) expect(variantPriceCents(hoodie, cell(hoodie, size, color))).toBe(HOODIE_BASE_CENTS);
    }
    const counted = hoodie.variants.filter((v) => v.stockCount !== null);
    expect(counted).toHaveLength(2);
    expect(cell(hoodie, "S", "Black").stockCount).toBe(5);
    expect(cell(hoodie, "M", "Navy").stockCount).toBe(0);
    // A count of 0 reads as sold out; an uncounted variant does not.
    expect(variantSoldOut(hoodie, cell(hoodie, "M", "Navy"))).toBe(true);
    expect(variantSoldOut(hoodie, cell(hoodie, "L", "Black"))).toBe(false);
    expect(hoodie.personalization).toEqual({ label: "Name to embroider", maxLength: 12 });
    expect(hoodie.copySource).toBe("owner");
  });

  it("adding a size keeps every existing row id, value and stock; dropping a color drops only its variants", async () => {
    const store = memoryCatalogStore();
    const first = await store.saveProduct("alpha-apparel", hoodieDraft(), ACT);
    const grown = await store.saveProduct("alpha-apparel", hoodieDraft({ id: first.id, sizes: ["S", "M", "L", "XL", "2XL"] }), ACT);
    expect(grown.id).toBe(first.id);
    expect(grown.variants).toHaveLength(15);
    for (const v of first.variants) expect(grown.variants.find((g) => g.id === v.id)).toEqual(v);
    const shrunk = await store.saveProduct("alpha-apparel", hoodieDraft({ id: first.id, colors: ["Black", "Navy"] }), ACT);
    expect(shrunk.variants).toHaveLength(8);
    expect(shrunk.options.some((o) => o.value === "Heather Gray")).toBe(false);
    expect(cell(shrunk, "S", "Black").id).toBe(cell(first, "S", "Black").id);
  });

  it("hide, sold out and reorder change only the flags and the order", async () => {
    const store = memoryCatalogStore();
    const hoodie = await store.saveProduct("alpha-apparel", hoodieDraft(), ACT);
    const hat = await store.saveProduct("alpha-apparel", hoodieDraft({ name: "Hat", sizes: [], colors: [], variants: [] }), ACT);
    expect(hat.variants).toHaveLength(1);
    await store.setProductFlags("alpha-apparel", hoodie.id, { hidden: true }, ACT);
    const out = await store.setProductFlags("alpha-apparel", hoodie.id, { soldOut: true }, ACT);
    expect(out).toMatchObject({ hidden: true, soldOut: true });
    expect(out.variants).toEqual(hoodie.variants);
    expect(variantSoldOut(out, out.variants[0]!)).toBe(true);
    await store.reorderProducts("alpha-apparel", [hat.id, hoodie.id]);
    expect((await store.catalog("alpha-apparel")).products.map((p) => p.name)).toEqual(["Hat", "Club hoodie"]);
    await store.removeProduct("alpha-apparel", hat.id);
    expect((await store.catalog("alpha-apparel")).products.map((p) => [p.name, p.position])).toEqual([["Club hoodie", 0]]);
  });

  it("removing a category keeps its products with no category", async () => {
    const store = memoryCatalogStore();
    const cat = await store.saveCategory("alpha-apparel", { name: "Hoodies" });
    const hoodie = await store.saveProduct("alpha-apparel", hoodieDraft({ categoryId: cat.id }), ACT);
    expect(hoodie.categoryId).toBe(cat.id);
    await store.removeCategory("alpha-apparel", cat.id);
    expect((await store.product("alpha-apparel", hoodie.id))?.categoryId).toBeNull();
  });
});

describe("validProductDraft", () => {
  const base: ProductDraft = hoodieDraft();

  it("the grid is sizes by colors, one list alone, or one default", () => {
    expect(gridCombinations(["S", "M"], ["Red"])).toEqual([
      { size: "S", color: "Red" },
      { size: "M", color: "Red" },
    ]);
    expect(gridCombinations([], ["Red", "Blue"])).toHaveLength(2);
    expect(gridCombinations([], [])).toEqual([{ size: null, color: null }]);
  });

  it("refuses each bad field by name", () => {
    expect(problem(() => validProductDraft({ ...base, name: " " }))).toBe("name");
    expect(problem(() => validProductDraft({ ...base, name: "two\nlines" }))).toBe("name");
    expect(problem(() => validProductDraft({ ...base, basePriceCents: -1 }))).toBe("price");
    expect(problem(() => validProductDraft({ ...base, basePriceCents: 12.5 }))).toBe("price");
    expect(problem(() => validProductDraft({ ...base, basePriceCents: CATALOG_LIMITS.maxPriceCents + 1 }))).toBe("price");
    expect(problem(() => validProductDraft({ ...base, sizes: ["S", "s"] }))).toBe("option_duplicate");
    expect(problem(() => validProductDraft({ ...base, sizes: ["a|b"] }))).toBe("option_value");
    expect(problem(() => validProductDraft({ ...base, sizes: Array.from({ length: 13 }, (_, i) => `S${i}`) }))).toBe("too_many_values");
    expect(problem(() => validProductDraft({ ...base, variants: [{ size: "S", color: "Black", priceCents: null, stockCount: -1, sku: null, soldOut: false }] }))).toBe("variant_stock");
    expect(problem(() => validProductDraft({ ...base, variants: [{ size: "S", color: "Black", priceCents: null, stockCount: null, sku: "bad sku", soldOut: false }] }))).toBe("sku");
    expect(
      problem(() =>
        validProductDraft({
          ...base,
          variants: [
            { size: "S", color: "Black", priceCents: null, stockCount: null, sku: "X", soldOut: false },
            { size: "M", color: "Black", priceCents: null, stockCount: null, sku: "X", soldOut: false },
          ],
        }),
      ),
    ).toBe("sku_taken");
    expect(problem(() => validProductDraft({ ...base, personalization: { label: "Name", maxLength: 0 } }))).toBe("personalization");
    expect(problem(() => validProductDraft({ ...base, personalization: { label: "", maxLength: 12 } }))).toBe("personalization");
    expect(problem(() => validProductDraft({ ...base, photoMediaIds: ["not-a-uuid"] }))).toBe("photos");
  });

  it("a cell for a combination the grid does not hold is dropped, and a missing cell takes defaults", () => {
    const v = validProductDraft({ ...base, sizes: ["S"], colors: ["Black"], variants: [{ size: "XXL", color: "Pink", priceCents: 1, stockCount: 1, sku: null, soldOut: true }] });
    expect(v.variants).toEqual([{ size: "S", color: "Black", priceCents: null, stockCount: null, sku: null, soldOut: false }]);
  });
});

let n = 0;
defineCatalogIsolationSuite("in-memory store", async () => {
  n++;
  return {
    store: memoryCatalogStore(),
    a: `alpha-apparel-${n}`,
    b: `bravo-apparel-${n}`,
    photoA: "aaaaaaaa-0000-4000-8000-000000000001",
    photoB: "bbbbbbbb-0000-4000-8000-000000000001",
  };
});
