/**
 * The shop's product catalog per tenant (issue #175, Shop 2 of 8, migration
 * 0056). Categories, products, size and color options, one variant per
 * combination, and product photos that are the tenant's own approved owner
 * photos (ADR-0019).
 *
 * Every method is keyed by tenant slug (ADR-0017): a call for slug A never
 * reads or changes slug B's rows, and an id from another tenant is answered
 * as if it did not exist. The application layer (src/app/_lib/shop/catalog.ts)
 * decides who may call; owner writes reach here only through server actions.
 *
 * The limits below are kept in step with 0056_shop_catalog.sql
 * (shop-catalog-migration.test.ts).
 *
 * Stock. A variant's stock count is recorded here and never lowered here.
 * The paid-order webhook in #177 lowers it; there is no hold at checkout.
 */

export const SHOP_CATEGORIES_TABLE = "shop_categories";
export const SHOP_PRODUCTS_TABLE = "shop_products";
export const SHOP_PRODUCT_OPTIONS_TABLE = "shop_product_options";
export const SHOP_PRODUCT_VARIANTS_TABLE = "shop_product_variants";
export const SHOP_PRODUCT_PHOTOS_TABLE = "shop_product_photos";

export const CATALOG_LIMITS = Object.freeze({
  categoryName: 60,
  categoriesPerTenant: 30,
  productName: 120,
  description: 2000,
  productsPerTenant: 500,
  optionValue: 40,
  valuesPerKind: 12,
  variantsPerProduct: 144,
  photosPerProduct: 8,
  personalizationLabel: 60,
  personalizationMaxLength: 100,
  maxPriceCents: 10_000_000,
  maxStock: 100_000,
  sku: 64,
  actor: 128,
});

export type OptionKind = "size" | "color";
export type CopySource = "owner" | "model";

export interface CatalogCategory {
  readonly id: string;
  readonly name: string;
  readonly position: number;
}

export interface ProductOption {
  readonly id: string;
  readonly kind: OptionKind;
  readonly value: string;
  readonly position: number;
}

export interface ProductVariant {
  readonly id: string;
  readonly sizeOptionId: string | null;
  readonly colorOptionId: string | null;
  /** Null: the product's base price applies. */
  readonly priceCents: number | null;
  /** Null: stock is not tracked for this variant. */
  readonly stockCount: number | null;
  readonly sku: string | null;
  readonly soldOut: boolean;
}

export interface ProductPhoto {
  readonly mediaId: string;
  readonly position: number;
}

export interface Personalization {
  /** What the buyer is asked, in the owner's words: "Name to embroider". */
  readonly label: string;
  readonly maxLength: number;
}

export interface CatalogProduct {
  readonly id: string;
  readonly categoryId: string | null;
  readonly name: string;
  readonly description: string;
  readonly copySource: CopySource;
  readonly basePriceCents: number;
  readonly hidden: boolean;
  readonly soldOut: boolean;
  readonly position: number;
  readonly personalization: Personalization | null;
  /** Sizes then colors, each in the owner's order. */
  readonly options: readonly ProductOption[];
  readonly variants: readonly ProductVariant[];
  readonly photos: readonly ProductPhoto[];
  readonly updatedBy: string;
  readonly updatedAt: Date;
}

export interface Catalog {
  readonly categories: readonly CatalogCategory[];
  readonly products: readonly CatalogProduct[];
}

/** One cell of the variant grid as the editor sends it, keyed by option values, not ids. */
export interface VariantDraft {
  readonly size: string | null;
  readonly color: string | null;
  readonly priceCents: number | null;
  readonly stockCount: number | null;
  readonly sku: string | null;
  readonly soldOut: boolean;
}

/** A whole product as the editor saves it. `id` absent: a new product, placed last. */
export interface ProductDraft {
  readonly id?: string;
  readonly categoryId: string | null;
  readonly name: string;
  readonly description: string;
  readonly copySource: CopySource;
  readonly basePriceCents: number;
  readonly personalization: Personalization | null;
  readonly sizes: readonly string[];
  readonly colors: readonly string[];
  /** Cells for combinations of `sizes` by `colors`. A missing cell takes defaults. */
  readonly variants: readonly VariantDraft[];
  readonly photoMediaIds: readonly string[];
}

export interface CatalogAct {
  readonly by: string;
  readonly at: Date;
}

export type CatalogProblem =
  | "name"
  | "description"
  | "price"
  | "category"
  | "option_value"
  | "option_duplicate"
  | "too_many_values"
  | "variant_price"
  | "variant_stock"
  | "sku"
  | "sku_taken"
  | "personalization"
  | "photos"
  | "too_many_products"
  | "too_many_categories"
  | "category_name"
  | "category_taken"
  | "not_found";

export class CatalogError extends Error {
  constructor(readonly problem: CatalogProblem) {
    super(`shop catalog: ${problem}`);
    this.name = "CatalogError";
  }
}

export function isCatalogError(value: unknown): value is CatalogError {
  return value instanceof CatalogError;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isCatalogId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

const SKU = /^[A-Za-z0-9._-]{1,64}$/;

function oneLine(value: string, max: number): boolean {
  const t = value.trim();
  return t.length >= 1 && t.length <= max && !/[\0\r\n]/.test(t);
}

const cents = (n: number | null, problem: CatalogProblem): void => {
  if (n === null) return;
  if (!Number.isInteger(n) || n < 0 || n > CATALOG_LIMITS.maxPriceCents) throw new CatalogError(problem);
};

/** Option values as stored: trimmed, inner runs of spaces collapsed. Compared case-insensitively. */
export function normalizeOptionValue(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

const valueKey = (v: string | null) => (v === null ? "" : normalizeOptionValue(v).toLowerCase());
export const variantKey = (size: string | null, color: string | null) => `${valueKey(size)}|${valueKey(color)}`;

/**
 * The combinations a product's grid holds: sizes by colors. One list empty,
 * the other alone; both empty, a single variant with neither.
 */
export function gridCombinations(sizes: readonly string[], colors: readonly string[]): { size: string | null; color: string | null }[] {
  const s: (string | null)[] = sizes.length ? [...sizes] : [null];
  const c: (string | null)[] = colors.length ? [...colors] : [null];
  return s.flatMap((size) => c.map((color) => ({ size, color })));
}

function checkValues(values: readonly string[]): string[] {
  if (values.length > CATALOG_LIMITS.valuesPerKind) throw new CatalogError("too_many_values");
  const out = values.map(normalizeOptionValue);
  for (const v of out) if (!oneLine(v, CATALOG_LIMITS.optionValue) || v.includes("|")) throw new CatalogError("option_value");
  if (new Set(out.map((v) => v.toLowerCase())).size !== out.length) throw new CatalogError("option_duplicate");
  return out;
}

/**
 * The draft as it will be stored, or a `CatalogError` naming the first
 * problem. Pure: the stores call it, and so does the editor's action before
 * it writes, so both answer the same.
 */
export function validProductDraft(draft: ProductDraft): ProductDraft {
  if (draft.id !== undefined && !isCatalogId(draft.id)) throw new CatalogError("not_found");
  if (!oneLine(draft.name, CATALOG_LIMITS.productName)) throw new CatalogError("name");
  if (draft.description.length > CATALOG_LIMITS.description || draft.description.includes("\0")) throw new CatalogError("description");
  cents(draft.basePriceCents, "price");
  if (draft.categoryId !== null && !isCatalogId(draft.categoryId)) throw new CatalogError("category");
  let personalization: Personalization | null = null;
  if (draft.personalization) {
    const { label, maxLength } = draft.personalization;
    if (!oneLine(label, CATALOG_LIMITS.personalizationLabel)) throw new CatalogError("personalization");
    if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > CATALOG_LIMITS.personalizationMaxLength) throw new CatalogError("personalization");
    personalization = { label: label.trim(), maxLength };
  }
  const sizes = checkValues(draft.sizes);
  const colors = checkValues(draft.colors);
  const combos = gridCombinations(sizes, colors);
  if (combos.length > CATALOG_LIMITS.variantsPerProduct) throw new CatalogError("too_many_values");
  const given = new Map(draft.variants.map((v) => [variantKey(v.size, v.color), v]));
  const skus = new Set<string>();
  const variants = combos.map(({ size, color }): VariantDraft => {
    const cell = given.get(variantKey(size, color));
    const priceCents = cell?.priceCents ?? null;
    const stockCount = cell?.stockCount ?? null;
    const sku = cell?.sku?.trim() ? cell.sku.trim() : null;
    cents(priceCents, "variant_price");
    if (stockCount !== null && (!Number.isInteger(stockCount) || stockCount < 0 || stockCount > CATALOG_LIMITS.maxStock)) throw new CatalogError("variant_stock");
    if (sku !== null) {
      if (!SKU.test(sku)) throw new CatalogError("sku");
      if (skus.has(sku)) throw new CatalogError("sku_taken");
      skus.add(sku);
    }
    return { size, color, priceCents, stockCount, sku, soldOut: cell?.soldOut ?? false };
  });
  const photos = [...draft.photoMediaIds];
  if (photos.length > CATALOG_LIMITS.photosPerProduct || new Set(photos).size !== photos.length || !photos.every(isCatalogId)) {
    throw new CatalogError("photos");
  }
  return {
    ...(draft.id !== undefined ? { id: draft.id } : {}),
    categoryId: draft.categoryId,
    name: draft.name.trim(),
    description: draft.description.trim(),
    copySource: draft.copySource,
    basePriceCents: draft.basePriceCents,
    personalization,
    sizes,
    colors,
    variants,
    photoMediaIds: photos,
  };
}

export function validCategoryName(name: string): string {
  if (!oneLine(name, CATALOG_LIMITS.categoryName)) throw new CatalogError("category_name");
  return name.trim().replace(/\s+/g, " ");
}

export function validAct(act: CatalogAct): CatalogAct {
  if (!oneLine(act.by, CATALOG_LIMITS.actor) || !(act.at instanceof Date) || Number.isNaN(act.at.getTime())) throw new Error("shop catalog: bad actor");
  return { by: act.by.trim(), at: act.at };
}

/** The price a buyer pays for a variant: its override, or the product's base price. */
export function variantPriceCents(product: Pick<CatalogProduct, "basePriceCents">, variant: Pick<ProductVariant, "priceCents">): number {
  return variant.priceCents ?? product.basePriceCents;
}

/** Sold out for a buyer: the product, the variant, or a tracked stock count of zero. */
export function variantSoldOut(product: Pick<CatalogProduct, "soldOut">, variant: Pick<ProductVariant, "soldOut" | "stockCount">): boolean {
  return product.soldOut || variant.soldOut || variant.stockCount === 0;
}

/** True when `ids` names each of `current` exactly once. */
export function sameIds(current: readonly string[], ids: readonly string[]): boolean {
  if (ids.length !== current.length || new Set(ids).size !== ids.length) return false;
  const have = new Set(current);
  return ids.every((id) => have.has(id));
}

export interface CatalogStore {
  /** The tenant's whole catalog, categories and products each in display order. */
  catalog(tenantSlug: string): Promise<Catalog>;
  product(tenantSlug: string, productId: string): Promise<CatalogProduct | null>;
  /** Create or replace a product, options, variants and photos together. Photos are checked by the caller. */
  saveProduct(tenantSlug: string, draft: ProductDraft, act: CatalogAct): Promise<CatalogProduct>;
  setProductFlags(tenantSlug: string, productId: string, flags: { readonly hidden?: boolean; readonly soldOut?: boolean }, act: CatalogAct): Promise<CatalogProduct>;
  /** `ids` names every product of the tenant once, in the new order. */
  reorderProducts(tenantSlug: string, ids: readonly string[]): Promise<void>;
  removeProduct(tenantSlug: string, productId: string): Promise<void>;
  saveCategory(tenantSlug: string, category: { readonly id?: string; readonly name: string }): Promise<CatalogCategory>;
  reorderCategories(tenantSlug: string, ids: readonly string[]): Promise<void>;
  /** Its products stay, with no category. */
  removeCategory(tenantSlug: string, categoryId: string): Promise<void>;
  /** Product and category counts per tenant with any, for /ops. */
  summary(): Promise<readonly { readonly tenantSlug: string; readonly products: number; readonly hidden: number; readonly categories: number }[]>;
  /**
   * Issue #177: lower tracked stock for a paid order, floored at zero. A
   * variant whose stock is not tracked, or that is not this tenant's, is left
   * alone. Called once per order by the order store (`applyStock`); the
   * Postgres order store does the same inside 0066's function instead.
   */
  lowerStock(tenantSlug: string, lines: readonly { readonly variantId: string; readonly qty: number }[]): Promise<void>;
}

interface TenantCatalog {
  categories: CatalogCategory[];
  products: CatalogProduct[];
}

/**
 * The in-memory store: files mode (local runs and screenshots) and tests.
 * The same rules as the Postgres adapter and 0056's constraints.
 */
export function memoryCatalogStore(options: { readonly newId?: () => string } = {}): CatalogStore {
  const tenants = new Map<string, TenantCatalog>();
  const newId = options.newId ?? (() => crypto.randomUUID());
  const of = (slug: string): TenantCatalog => {
    let t = tenants.get(slug);
    if (!t) {
      t = { categories: [], products: [] };
      tenants.set(slug, t);
    }
    return t;
  };
  const peek = (slug: string): TenantCatalog | undefined => tenants.get(slug);
  const ordered = <T extends { position: number }>(rows: readonly T[]) => [...rows].sort((a, b) => a.position - b.position);
  const reposition = <T extends { id: string; position: number }>(rows: T[]): T[] => ordered(rows).map((r, i) => ({ ...r, position: i }));

  function find(slug: string, productId: string): CatalogProduct {
    const p = isCatalogId(productId) ? peek(slug)?.products.find((x) => x.id === productId) : undefined;
    if (!p) throw new CatalogError("not_found");
    return p;
  }

  function replace(slug: string, product: CatalogProduct): CatalogProduct {
    const t = of(slug);
    t.products = t.products.map((p) => (p.id === product.id ? product : p));
    return product;
  }

  return {
    async catalog(slug) {
      const t = peek(slug);
      return { categories: ordered(t?.categories ?? []), products: ordered(t?.products ?? []) };
    },

    async product(slug, productId) {
      try {
        return find(slug, productId);
      } catch {
        return null;
      }
    },

    async saveProduct(slug, input, rawAct) {
      const act = validAct(rawAct);
      const draft = validProductDraft(input);
      const t = of(slug);
      if (draft.categoryId !== null && !t.categories.some((c) => c.id === draft.categoryId)) throw new CatalogError("category");
      const existing = draft.id !== undefined ? find(slug, draft.id) : null;
      if (!existing && t.products.length >= CATALOG_LIMITS.productsPerTenant) throw new CatalogError("too_many_products");
      const taken = new Set(t.products.filter((p) => p.id !== existing?.id).flatMap((p) => p.variants.map((v) => v.sku).filter((s): s is string => s !== null)));
      if (draft.variants.some((v) => v.sku !== null && taken.has(v.sku))) throw new CatalogError("sku_taken");

      // Options keep their ids when a value survives (case-insensitively), so
      // a variant's row, and in #177 its order lines, keep pointing at it.
      const keep = (kind: OptionKind, values: readonly string[]): ProductOption[] =>
        values.map((value, position) => {
          const old = existing?.options.find((o) => o.kind === kind && o.value.toLowerCase() === value.toLowerCase());
          return { id: old?.id ?? newId(), kind, value, position };
        });
      const options = [...keep("size", draft.sizes), ...keep("color", draft.colors)];
      const optionId = (kind: OptionKind, value: string | null) => (value === null ? null : options.find((o) => o.kind === kind && o.value === value)!.id);
      const variants = draft.variants.map((v): ProductVariant => {
        const sizeOptionId = optionId("size", v.size);
        const colorOptionId = optionId("color", v.color);
        const old = existing?.variants.find((x) => x.sizeOptionId === sizeOptionId && x.colorOptionId === colorOptionId);
        return { id: old?.id ?? newId(), sizeOptionId, colorOptionId, priceCents: v.priceCents, stockCount: v.stockCount, sku: v.sku, soldOut: v.soldOut };
      });
      const product: CatalogProduct = {
        id: existing?.id ?? newId(),
        categoryId: draft.categoryId,
        name: draft.name,
        description: draft.description,
        copySource: draft.copySource,
        basePriceCents: draft.basePriceCents,
        hidden: existing?.hidden ?? false,
        soldOut: existing?.soldOut ?? false,
        position: existing?.position ?? t.products.length,
        personalization: draft.personalization,
        options,
        variants,
        photos: draft.photoMediaIds.map((mediaId, position) => ({ mediaId, position })),
        updatedBy: act.by,
        updatedAt: act.at,
      };
      if (existing) return replace(slug, product);
      t.products.push(product);
      return product;
    },

    async setProductFlags(slug, productId, flags, rawAct) {
      const act = validAct(rawAct);
      const p = find(slug, productId);
      return replace(slug, { ...p, hidden: flags.hidden ?? p.hidden, soldOut: flags.soldOut ?? p.soldOut, updatedBy: act.by, updatedAt: act.at });
    },

    async reorderProducts(slug, ids) {
      const t = peek(slug);
      if (!t || !sameIds(t.products.map((p) => p.id), ids)) throw new CatalogError("not_found");
      t.products = t.products.map((p) => ({ ...p, position: ids.indexOf(p.id) }));
    },

    async removeProduct(slug, productId) {
      find(slug, productId);
      const t = of(slug);
      t.products = reposition(t.products.filter((p) => p.id !== productId));
    },

    async saveCategory(slug, input) {
      const name = validCategoryName(input.name);
      const t = of(slug);
      const existing = input.id !== undefined ? t.categories.find((c) => c.id === input.id) : undefined;
      if (input.id !== undefined && !existing) throw new CatalogError("not_found");
      if (t.categories.some((c) => c.id !== existing?.id && c.name.toLowerCase() === name.toLowerCase())) throw new CatalogError("category_taken");
      if (!existing && t.categories.length >= CATALOG_LIMITS.categoriesPerTenant) throw new CatalogError("too_many_categories");
      const row: CatalogCategory = { id: existing?.id ?? newId(), name, position: existing?.position ?? t.categories.length };
      t.categories = existing ? t.categories.map((c) => (c.id === row.id ? row : c)) : [...t.categories, row];
      return row;
    },

    async reorderCategories(slug, ids) {
      const t = peek(slug);
      if (!t || !sameIds(t.categories.map((c) => c.id), ids)) throw new CatalogError("not_found");
      t.categories = t.categories.map((c) => ({ ...c, position: ids.indexOf(c.id) }));
    },

    async removeCategory(slug, categoryId) {
      const t = peek(slug);
      if (!t || !t.categories.some((c) => c.id === categoryId)) throw new CatalogError("not_found");
      t.categories = reposition(t.categories.filter((c) => c.id !== categoryId));
      t.products = t.products.map((p) => (p.categoryId === categoryId ? { ...p, categoryId: null } : p));
    },

    async lowerStock(slug, lines) {
      const t = peek(slug);
      if (!t) return;
      for (const { variantId, qty } of lines) {
        if (!Number.isInteger(qty) || qty < 1) continue;
        t.products = t.products.map((p) => ({
          ...p,
          variants: p.variants.map((v) => (v.id === variantId && v.stockCount !== null ? { ...v, stockCount: Math.max(0, v.stockCount - qty) } : v)),
        }));
      }
    },

    async summary() {
      return [...tenants.entries()]
        .filter(([, t]) => t.products.length > 0 || t.categories.length > 0)
        .map(([tenantSlug, t]) => ({ tenantSlug, products: t.products.length, hidden: t.products.filter((p) => p.hidden).length, categories: t.categories.length }))
        .sort((a, b) => a.tenantSlug.localeCompare(b.tenantSlug));
    },
  };
}
