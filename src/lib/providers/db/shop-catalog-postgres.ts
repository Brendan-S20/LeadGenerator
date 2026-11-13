import { z } from "zod";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";
import {
  CATALOG_LIMITS,
  CatalogError,
  SHOP_CATEGORIES_TABLE,
  SHOP_PRODUCTS_TABLE,
  SHOP_PRODUCT_OPTIONS_TABLE,
  SHOP_PRODUCT_PHOTOS_TABLE,
  SHOP_PRODUCT_VARIANTS_TABLE,
  isCatalogId,
  sameIds,
  validAct,
  validCategoryName,
  validProductDraft,
  type CatalogCategory,
  type CatalogProduct,
  type CatalogStore,
  type OptionKind,
  type ProductOption,
  type ProductVariant,
} from "./shop-catalog";

/**
 * `CatalogStore` over migration 0056 (issue #175). Service role: 0056 leaves
 * no grant to anon or authenticated, so this adapter is the only reader, and
 * every query is filtered by the tenant id resolved from the slug (ADR-0017).
 * 0056's composite foreign keys hold the same line in the schema: no row can
 * name another tenant's category, product or option.
 *
 * Not wired while 0056 is unapplied (`src/app/_lib/shop/catalog-wiring.ts`).
 *
 * A product save is several statements over PostgREST, not one transaction:
 * the product row, then options kept, added and dropped, then variants, then
 * photos. Each step converges, so a save that fails part way leaves a product
 * the owner can open and save again to finish. A later phase can move it to
 * one RPC if order lines (#177) need it atomic.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const IdRow = z.object({ id: z.string() });

const CategoryRaw = z.object({ id: z.string(), name: z.string(), position: z.number().int() });
const ProductRaw = z.object({
  id: z.string(),
  category_id: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  copy_source: z.enum(["owner", "model"]),
  base_price_cents: z.number().int(),
  hidden: z.boolean(),
  sold_out: z.boolean(),
  position: z.number().int(),
  personalization_label: z.string().nullable(),
  personalization_max_length: z.number().int().nullable(),
  updated_by: z.string(),
  updated_at: Timestamp,
});
const OptionRaw = z.object({ id: z.string(), product_id: z.string(), kind: z.enum(["size", "color"]), value: z.string(), position: z.number().int() });
const VariantRaw = z.object({
  id: z.string(),
  product_id: z.string(),
  size_option_id: z.string().nullable(),
  color_option_id: z.string().nullable(),
  price_cents: z.number().int().nullable(),
  stock_count: z.number().int().nullable(),
  sku: z.string().nullable(),
  sold_out: z.boolean(),
});
const PhotoRaw = z.object({ product_id: z.string(), media_id: z.string(), position: z.number().int() });

const PRODUCT_COLS =
  "id, category_id, name, description, copy_source, base_price_cents, hidden, sold_out, position, personalization_label, personalization_max_length, updated_by, updated_at";
const OPTION_COLS = "id, product_id, kind, value, position";
const VARIANT_COLS = "id, product_id, size_option_id, color_option_id, price_cents, stock_count, sku, sold_out";
const PHOTO_COLS = "product_id, media_id, position";

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export interface PostgresCatalogOptions extends DbClientOptions {
  readonly client?: DbClient;
}

export function postgresCatalogStore(options: PostgresCatalogOptions = {}): CatalogStore {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${parsed.error.issues[0]?.path.join(".") || "(root)"}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string | null> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    return data === null || data === undefined ? null : parse(op, IdRow, data).id;
  }

  async function mustTenant(op: string, slug: string): Promise<string> {
    const id = await tenantId(op, slug);
    if (id === null) throw new CatalogError("not_found");
    return id;
  }

  function assemble(
    raw: z.infer<typeof ProductRaw>,
    options: readonly z.infer<typeof OptionRaw>[],
    variants: readonly z.infer<typeof VariantRaw>[],
    photos: readonly z.infer<typeof PhotoRaw>[],
  ): CatalogProduct {
    const mine = <T extends { product_id: string }>(rows: readonly T[]) => rows.filter((r) => r.product_id === raw.id);
    const opts: ProductOption[] = mine(options)
      .map((o) => ({ id: o.id, kind: o.kind as OptionKind, value: o.value, position: o.position }))
      .sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === "size" ? -1 : 1));
    const order = (v: z.infer<typeof VariantRaw>) => {
      const s = opts.find((o) => o.id === v.size_option_id)?.position ?? -1;
      const c = opts.find((o) => o.id === v.color_option_id)?.position ?? -1;
      return s * 1000 + c;
    };
    const vars: ProductVariant[] = [...mine(variants)]
      .sort((a, b) => order(a) - order(b))
      .map((v) => ({ id: v.id, sizeOptionId: v.size_option_id, colorOptionId: v.color_option_id, priceCents: v.price_cents, stockCount: v.stock_count, sku: v.sku, soldOut: v.sold_out }));
    return {
      id: raw.id,
      categoryId: raw.category_id,
      name: raw.name,
      description: raw.description,
      copySource: raw.copy_source,
      basePriceCents: raw.base_price_cents,
      hidden: raw.hidden,
      soldOut: raw.sold_out,
      position: raw.position,
      personalization:
        raw.personalization_label !== null && raw.personalization_max_length !== null ? { label: raw.personalization_label, maxLength: raw.personalization_max_length } : null,
      options: opts,
      variants: vars,
      photos: mine(photos)
        .map((p) => ({ mediaId: p.media_id, position: p.position }))
        .sort((a, b) => a.position - b.position),
      updatedBy: raw.updated_by,
      updatedAt: new Date(raw.updated_at),
    };
  }

  async function load(op: string, tenant: string, productId?: string): Promise<CatalogProduct[]> {
    const scoped = (table: string, cols: string) => {
      const q = client.from(table).select(cols).eq("tenant_id", tenant);
      return productId ? q.eq(table === SHOP_PRODUCTS_TABLE ? "id" : "product_id", productId) : q;
    };
    const [p, o, v, ph] = await Promise.all([
      exec(op, scoped(SHOP_PRODUCTS_TABLE, PRODUCT_COLS).order("position").order("id").limit(CATALOG_LIMITS.productsPerTenant)),
      exec(op, scoped(SHOP_PRODUCT_OPTIONS_TABLE, OPTION_COLS).limit(20_000)),
      exec(op, scoped(SHOP_PRODUCT_VARIANTS_TABLE, VARIANT_COLS).limit(80_000)),
      exec(op, scoped(SHOP_PRODUCT_PHOTOS_TABLE, PHOTO_COLS).limit(5_000)),
    ]);
    const options = parse(op, z.array(OptionRaw), o.data ?? []);
    const variants = parse(op, z.array(VariantRaw), v.data ?? []);
    const photos = parse(op, z.array(PhotoRaw), ph.data ?? []);
    return parse(op, z.array(ProductRaw), p.data ?? []).map((raw) => assemble(raw, options, variants, photos));
  }

  async function categories(op: string, tenant: string): Promise<CatalogCategory[]> {
    const { data } = await exec(op, client.from(SHOP_CATEGORIES_TABLE).select("id, name, position").eq("tenant_id", tenant).order("position").order("id"));
    return parse(op, z.array(CategoryRaw), data ?? []);
  }

  async function one(op: string, tenant: string, productId: string): Promise<CatalogProduct> {
    if (!isCatalogId(productId)) throw new CatalogError("not_found");
    const [product] = await load(op, tenant, productId);
    if (!product) throw new CatalogError("not_found");
    return product;
  }

  const changed = (data: unknown) => Array.isArray(data) && data.length > 0;

  async function reorder(op: string, table: string, tenant: string, current: readonly string[], ids: readonly string[]): Promise<void> {
    if (!sameIds(current, ids)) throw new CatalogError("not_found");
    for (const [position, id] of ids.entries()) {
      await exec(op, client.from(table).update({ position }).eq("tenant_id", tenant).eq("id", id));
    }
  }

  return {
    async catalog(slug) {
      const op = "shopCatalog.catalog";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return { categories: [], products: [] };
      const [cats, products] = await Promise.all([categories(op, tenant), load(op, tenant)]);
      return { categories: cats, products };
    },

    async product(slug, productId) {
      const op = "shopCatalog.product";
      const tenant = await tenantId(op, slug);
      if (tenant === null || !isCatalogId(productId)) return null;
      return (await load(op, tenant, productId))[0] ?? null;
    },

    async saveProduct(slug, input, rawAct) {
      const op = "shopCatalog.saveProduct";
      const act = validAct(rawAct);
      const draft = validProductDraft(input);
      const tenant = await mustTenant(op, slug);
      if (draft.categoryId !== null && !(await categories(op, tenant)).some((c) => c.id === draft.categoryId)) throw new CatalogError("category");
      const columns = {
        category_id: draft.categoryId,
        name: draft.name,
        description: draft.description,
        copy_source: draft.copySource,
        base_price_cents: draft.basePriceCents,
        personalization_label: draft.personalization?.label ?? null,
        personalization_max_length: draft.personalization?.maxLength ?? null,
        updated_by: act.by,
        updated_at: act.at.toISOString(),
      };
      let productId: string;
      let existing: CatalogProduct | null = null;
      if (draft.id !== undefined) {
        existing = await one(op, tenant, draft.id);
        const { data } = await exec(op, client.from(SHOP_PRODUCTS_TABLE).update(columns).eq("tenant_id", tenant).eq("id", draft.id).select("id"));
        if (!changed(data)) throw new CatalogError("not_found");
        productId = draft.id;
      } else {
        const { count } = (await exec(op, client.from(SHOP_PRODUCTS_TABLE).select("id", { count: "exact", head: true }).eq("tenant_id", tenant))) as Result & { count: number | null };
        if ((count ?? 0) >= CATALOG_LIMITS.productsPerTenant) throw new CatalogError("too_many_products");
        const { data } = await exec(op, client.from(SHOP_PRODUCTS_TABLE).insert({ tenant_id: tenant, position: count ?? 0, ...columns }).select("id").single());
        productId = parse(op, IdRow, data).id;
      }

      // Options: keep a value's row (case-insensitive match), add new ones, drop the rest.
      const want = (kind: OptionKind, values: readonly string[]) => values.map((value, position) => ({ kind, value, position }));
      const wanted = [...want("size", draft.sizes), ...want("color", draft.colors)];
      const old = existing?.options ?? [];
      const match = (w: { kind: OptionKind; value: string }) => old.find((o) => o.kind === w.kind && o.value.toLowerCase() === w.value.toLowerCase());
      const dropped = old.filter((o) => !wanted.some((w) => match(w)?.id === o.id));
      if (dropped.length) {
        // Their variants go with them (0056 cascades).
        await exec(op, client.from(SHOP_PRODUCT_OPTIONS_TABLE).delete().eq("tenant_id", tenant).eq("product_id", productId).in("id", dropped.map((o) => o.id)));
      }
      const ids = new Map<string, string>();
      for (const w of wanted) {
        const kept = match(w);
        if (kept) {
          await exec(op, client.from(SHOP_PRODUCT_OPTIONS_TABLE).update({ value: w.value, position: w.position }).eq("tenant_id", tenant).eq("id", kept.id));
          ids.set(`${w.kind}|${w.value}`, kept.id);
        } else {
          const { data } = await exec(op, client.from(SHOP_PRODUCT_OPTIONS_TABLE).insert({ tenant_id: tenant, product_id: productId, kind: w.kind, value: w.value, position: w.position }).select("id").single());
          ids.set(`${w.kind}|${w.value}`, parse(op, IdRow, data).id);
        }
      }
      const optionId = (kind: OptionKind, value: string | null) => (value === null ? null : ids.get(`${kind}|${value}`)!);

      // Variants: one row per combination, matched on its option ids.
      const { data: currentRaw } = await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).select(VARIANT_COLS).eq("tenant_id", tenant).eq("product_id", productId));
      const current = parse(op, z.array(VariantRaw), currentRaw ?? []);
      const desired = draft.variants.map((v) => ({ v, size: optionId("size", v.size), color: optionId("color", v.color) }));
      const stale = current.filter((c) => !desired.some((d) => d.size === c.size_option_id && d.color === c.color_option_id));
      if (stale.length) await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).delete().eq("tenant_id", tenant).in("id", stale.map((s) => s.id)));
      try {
        for (const d of desired) {
          const row = { price_cents: d.v.priceCents, stock_count: d.v.stockCount, sku: d.v.sku, sold_out: d.v.soldOut, updated_at: act.at.toISOString() };
          const found = current.find((c) => c.size_option_id === d.size && c.color_option_id === d.color);
          if (found) await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).update(row).eq("tenant_id", tenant).eq("id", found.id));
          else await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).insert({ tenant_id: tenant, product_id: productId, size_option_id: d.size, color_option_id: d.color, ...row }));
        }
      } catch (error) {
        if (error instanceof DbError && error.kind === "conflict") throw new CatalogError("sku_taken");
        throw error;
      }

      // Photos: replaced in the order given. 0056's guard refuses another tenant's or a stock photo.
      await exec(op, client.from(SHOP_PRODUCT_PHOTOS_TABLE).delete().eq("tenant_id", tenant).eq("product_id", productId));
      if (draft.photoMediaIds.length) {
        try {
          await exec(
            op,
            client.from(SHOP_PRODUCT_PHOTOS_TABLE).insert(draft.photoMediaIds.map((media_id, position) => ({ tenant_id: tenant, product_id: productId, media_id, position }))),
          );
        } catch (error) {
          if (error instanceof DbError && (error.kind === "refused" || error.kind === "constraint")) throw new CatalogError("photos");
          throw error;
        }
      }
      return one(op, tenant, productId);
    },

    async setProductFlags(slug, productId, flags, rawAct) {
      const op = "shopCatalog.setProductFlags";
      const act = validAct(rawAct);
      const tenant = await mustTenant(op, slug);
      if (!isCatalogId(productId)) throw new CatalogError("not_found");
      const patch: Record<string, unknown> = { updated_by: act.by, updated_at: act.at.toISOString() };
      if (flags.hidden !== undefined) patch.hidden = flags.hidden;
      if (flags.soldOut !== undefined) patch.sold_out = flags.soldOut;
      const { data } = await exec(op, client.from(SHOP_PRODUCTS_TABLE).update(patch).eq("tenant_id", tenant).eq("id", productId).select("id"));
      if (!changed(data)) throw new CatalogError("not_found");
      return one(op, tenant, productId);
    },

    async reorderProducts(slug, ids) {
      const op = "shopCatalog.reorderProducts";
      const tenant = await mustTenant(op, slug);
      const { data } = await exec(op, client.from(SHOP_PRODUCTS_TABLE).select("id").eq("tenant_id", tenant));
      await reorder(op, SHOP_PRODUCTS_TABLE, tenant, parse(op, z.array(IdRow), data ?? []).map((r) => r.id), ids);
    },

    async removeProduct(slug, productId) {
      const op = "shopCatalog.removeProduct";
      const tenant = await mustTenant(op, slug);
      if (!isCatalogId(productId)) throw new CatalogError("not_found");
      const { data } = await exec(op, client.from(SHOP_PRODUCTS_TABLE).delete().eq("tenant_id", tenant).eq("id", productId).select("id"));
      if (!changed(data)) throw new CatalogError("not_found");
    },

    async saveCategory(slug, input) {
      const op = "shopCatalog.saveCategory";
      const name = validCategoryName(input.name);
      const tenant = await mustTenant(op, slug);
      const current = await categories(op, tenant);
      if (input.id !== undefined && !current.some((c) => c.id === input.id)) throw new CatalogError("not_found");
      if (current.some((c) => c.id !== input.id && c.name.toLowerCase() === name.toLowerCase())) throw new CatalogError("category_taken");
      if (input.id === undefined && current.length >= CATALOG_LIMITS.categoriesPerTenant) throw new CatalogError("too_many_categories");
      try {
        const query =
          input.id !== undefined
            ? client.from(SHOP_CATEGORIES_TABLE).update({ name, updated_at: new Date().toISOString() }).eq("tenant_id", tenant).eq("id", input.id).select("id, name, position").single()
            : client.from(SHOP_CATEGORIES_TABLE).insert({ tenant_id: tenant, name, position: current.length }).select("id, name, position").single();
        const { data } = await exec(op, query);
        return parse(op, CategoryRaw, data);
      } catch (error) {
        if (error instanceof DbError && error.kind === "conflict") throw new CatalogError("category_taken");
        throw error;
      }
    },

    async reorderCategories(slug, ids) {
      const op = "shopCatalog.reorderCategories";
      const tenant = await mustTenant(op, slug);
      await reorder(op, SHOP_CATEGORIES_TABLE, tenant, (await categories(op, tenant)).map((c) => c.id), ids);
    },

    async removeCategory(slug, categoryId) {
      const op = "shopCatalog.removeCategory";
      const tenant = await mustTenant(op, slug);
      if (!isCatalogId(categoryId)) throw new CatalogError("not_found");
      // Products keep their place with no category (0056: on delete set null).
      const { data } = await exec(op, client.from(SHOP_CATEGORIES_TABLE).delete().eq("tenant_id", tenant).eq("id", categoryId).select("id"));
      if (!changed(data)) throw new CatalogError("not_found");
      const rest = await categories(op, tenant);
      await reorder(op, SHOP_CATEGORIES_TABLE, tenant, rest.map((c) => c.id), rest.map((c) => c.id));
    },

    async lowerStock(slug, lines) {
      const op = "shopCatalog.lowerStock";
      const tenant = await mustTenant(op, slug);
      // Compare and set per variant, so two orders landing together never
      // both subtract from the same read. The order store in postgres mode
      // uses 0066's function instead, which does this inside one statement.
      const Stock = z.object({ stock_count: z.number().int().nullable() });
      for (const { variantId, qty } of lines) {
        if (!isCatalogId(variantId) || !Number.isInteger(qty) || qty < 1) continue;
        for (let attempt = 0; attempt < 5; attempt++) {
          const { data } = await exec(op, client.from(SHOP_PRODUCT_VARIANTS_TABLE).select("stock_count").eq("tenant_id", tenant).eq("id", variantId).maybeSingle());
          if (data === null || data === undefined) break;
          const current = parse(op, Stock, data).stock_count;
          if (current === null) break;
          const next = Math.max(0, current - qty);
          const { data: updated } = await exec(
            op,
            client.from(SHOP_PRODUCT_VARIANTS_TABLE).update({ stock_count: next, updated_at: new Date().toISOString() }).eq("tenant_id", tenant).eq("id", variantId).eq("stock_count", current).select("id"),
          );
          if (changed(updated)) break;
        }
      }
    },

    async summary() {
      const op = "shopCatalog.summary";
      const Row = z.object({ hidden: z.boolean(), tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).min(1)]) });
      const CatRow = z.object({ tenants: Row.shape.tenants });
      const slugOf = (t: z.infer<typeof Row>["tenants"]) => (Array.isArray(t) ? t[0]!.slug : t.slug);
      const [p, c] = await Promise.all([
        exec(op, client.from(SHOP_PRODUCTS_TABLE).select("hidden, tenants!inner(slug)").limit(50_000)),
        exec(op, client.from(SHOP_CATEGORIES_TABLE).select("tenants!inner(slug)").limit(50_000)),
      ]);
      const by = new Map<string, { tenantSlug: string; products: number; hidden: number; categories: number }>();
      const row = (slug: string) => {
        if (!by.has(slug)) by.set(slug, { tenantSlug: slug, products: 0, hidden: 0, categories: 0 });
        return by.get(slug)!;
      };
      for (const r of parse(op, z.array(Row), p.data ?? [])) {
        const t = row(slugOf(r.tenants));
        t.products++;
        if (r.hidden) t.hidden++;
      }
      for (const r of parse(op, z.array(CatRow), c.data ?? [])) row(slugOf(r.tenants)).categories++;
      return [...by.values()].sort((a, b) => a.tenantSlug.localeCompare(b.tenantSlug));
    },
  };
}
