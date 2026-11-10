import { describe, expect, it } from "vitest";
import { isCatalogError, type CatalogProduct, type CatalogStore, type ProductDraft } from "./shop-catalog";

/**
 * Tenant isolation for every 0056 table, at the store layer (issue #175,
 * ADR-0017): a call for slug A never reads or changes slug B's categories,
 * products, options, variants or product photos, whatever B holds, and an id
 * from B is answered as not found.
 *
 * Not a test file: run by `shop-catalog.test.ts` over the in-memory store and
 * by `shop-catalog.pg.test.ts` over the Postgres adapter on scratch Postgres.
 * The caller supplies two tenants and one approved owner photo each.
 */

export interface IsolationWorld {
  readonly store: CatalogStore;
  readonly a: string;
  readonly b: string;
  /** One owner photo media id per tenant, each usable on that tenant's products only. */
  readonly photoA: string;
  readonly photoB: string;
}

const ACT = { by: "owner", at: new Date("2026-11-10T12:00:00.000Z") };

function product(over: Partial<ProductDraft>): ProductDraft {
  return {
    categoryId: null,
    name: "Product",
    description: "",
    copySource: "owner",
    basePriceCents: 2000,
    personalization: null,
    sizes: ["S", "M"],
    colors: ["Black"],
    variants: [{ size: "S", color: "Black", priceCents: null, stockCount: 3, sku: "SKU-1", soldOut: false }],
    photoMediaIds: [],
    ...over,
  };
}

async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (isCatalogError(error)) return error.problem;
    throw error;
  }
  throw new Error("expected a refusal");
}

const rowIds = (p: CatalogProduct) => [p.id, ...p.options.map((o) => o.id), ...p.variants.map((v) => v.id)];

export function defineCatalogIsolationSuite(label: string, world: () => Promise<IsolationWorld>): void {
  describe(`tenant isolation for the shop catalog (${label}): slug A never reads or changes slug B`, () => {
    async function seedB(w: IsolationWorld) {
      const category = await w.store.saveCategory(w.b, { name: "Hats" });
      const hat = await w.store.saveProduct(w.b, product({ name: "Trucker hat", categoryId: category.id, photoMediaIds: [w.photoB] }), ACT);
      return { category, hat };
    }

    it("shop_categories: B's categories are not in A's reads, and A cannot rename, move or remove one", async () => {
      const w = await world();
      const { category } = await seedB(w);
      expect((await w.store.catalog(w.a)).categories).toEqual([]);
      expect(await refusal(() => w.store.saveCategory(w.a, { id: category.id, name: "Mine now" }))).toBe("not_found");
      expect(await refusal(() => w.store.removeCategory(w.a, category.id))).toBe("not_found");
      expect(await refusal(() => w.store.reorderCategories(w.a, [category.id]))).toBe("not_found");
      // The same name is free in A: names are unique per tenant only.
      await w.store.saveCategory(w.a, { name: "Hats" });
      expect((await w.store.catalog(w.b)).categories.map((c) => [c.id, c.name])).toEqual([[category.id, "Hats"]]);
    });

    it("shop_products: B's products are not in A's reads, and A cannot change, hide, move or remove one", async () => {
      const w = await world();
      const { hat } = await seedB(w);
      expect((await w.store.catalog(w.a)).products).toEqual([]);
      expect(await w.store.product(w.a, hat.id)).toBeNull();
      expect(await refusal(() => w.store.saveProduct(w.a, product({ id: hat.id, name: "Taken" }), ACT))).toBe("not_found");
      expect(await refusal(() => w.store.setProductFlags(w.a, hat.id, { hidden: true }, ACT))).toBe("not_found");
      expect(await refusal(() => w.store.removeProduct(w.a, hat.id))).toBe("not_found");
      expect(await refusal(() => w.store.reorderProducts(w.a, [hat.id]))).toBe("not_found");
      const after = await w.store.product(w.b, hat.id);
      expect(after).toEqual(hat);
    });

    it("shop_products: A cannot file a product under B's category", async () => {
      const w = await world();
      const { category } = await seedB(w);
      expect(await refusal(() => w.store.saveProduct(w.a, product({ categoryId: category.id }), ACT))).toBe("category");
      expect((await w.store.catalog(w.a)).products).toEqual([]);
    });

    it("shop_product_options and shop_product_variants: no B row reaches A, and a SKU is unique per tenant only", async () => {
      const w = await world();
      const { hat } = await seedB(w);
      const mine = await w.store.saveProduct(w.a, product({ name: "Beanie" }), ACT);
      const a = await w.store.catalog(w.a);
      const bIds = new Set(rowIds(hat));
      for (const p of a.products) for (const id of rowIds(p)) expect(bIds.has(id)).toBe(false);
      // Both tenants hold SKU-1: no clash across tenants.
      expect(mine.variants.find((v) => v.sku === "SKU-1")).toBeDefined();
      expect(hat.variants.find((v) => v.sku === "SKU-1")).toBeDefined();
      // Within a tenant, a second product cannot reuse it.
      expect(await refusal(() => w.store.saveProduct(w.a, product({ name: "Scarf" }), ACT))).toBe("sku_taken");
      expect((await w.store.product(w.b, hat.id))?.variants).toEqual(hat.variants);
    });

    it("shop_product_photos: B's photo links are not in A's reads", async () => {
      const w = await world();
      const { hat } = await seedB(w);
      const mine = await w.store.saveProduct(w.a, product({ name: "Tote", variants: [], photoMediaIds: [w.photoA] }), ACT);
      expect(mine.photos.map((p) => p.mediaId)).toEqual([w.photoA]);
      const aPhotos = (await w.store.catalog(w.a)).products.flatMap((p) => p.photos.map((ph) => ph.mediaId));
      expect(aPhotos).toEqual([w.photoA]);
      expect(hat.photos.map((p) => p.mediaId)).toEqual([w.photoB]);
    });

    it("summary counts each tenant's rows under its own slug", async () => {
      const w = await world();
      await seedB(w);
      await w.store.saveProduct(w.a, product({ name: "Beanie", variants: [] }), ACT);
      const rows = await w.store.summary();
      expect(rows.find((r) => r.tenantSlug === w.a)).toMatchObject({ products: 1, categories: 0 });
      expect(rows.find((r) => r.tenantSlug === w.b)).toMatchObject({ products: 1, categories: 1 });
    });
  });
}
