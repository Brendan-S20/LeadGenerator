import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATALOG_LIMITS,
  SHOP_CATEGORIES_TABLE,
  SHOP_PRODUCTS_TABLE,
  SHOP_PRODUCT_OPTIONS_TABLE,
  SHOP_PRODUCT_PHOTOS_TABLE,
  SHOP_PRODUCT_VARIANTS_TABLE,
} from "./shop-catalog";

/**
 * Migration 0056 (issue #175) checked as a file, without a database: the
 * tables and columns the Postgres adapter reads, the limits the store
 * enforces, the tenant-scoped access, and the DOWN block. The database proof
 * is scripts/shop-catalog-scratch-proof.sh (psql on a throwaway cluster) and
 * shop-catalog.pg.test.ts (the adapter over PostgREST).
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0056_shop_catalog.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const ADAPTER = readFileSync(join(process.cwd(), "src/lib/providers/db/shop-catalog-postgres.ts"), "utf8");
const TABLES = [SHOP_CATEGORIES_TABLE, SHOP_PRODUCTS_TABLE, SHOP_PRODUCT_OPTIONS_TABLE, SHOP_PRODUCT_VARIANTS_TABLE, SHOP_PRODUCT_PHOTOS_TABLE];

function table(name: string): string {
  const start = CODE.indexOf(`create table ${name} (`);
  expect(start, name).toBeGreaterThan(-1);
  return CODE.slice(start, CODE.indexOf("\n);", start));
}

describe("0056_shop_catalog.sql", () => {
  it("is the only 0056, says it is not applied, names the issue, and leaves 0052 alone", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0056_"))).toEqual(["0056_shop_catalog.sql"]);
    // 0052 belongs to #68's growth SMS alerts (PR #157); the shop catalog never takes it.
    expect(readdirSync(DIR).filter((f) => f.startsWith("0052_") && f !== "0052_growth_sms_alerts.sql")).toEqual([]);
    expect(SQL).toMatch(/^-- 0056: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #175/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("carries a DOWN block that drops every table it adds and its function, children first", () => {
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)"))
      .split("\n")
      .filter((l) => l.startsWith("--   "))
      .map((l) => l.slice(5));
    expect(down).toEqual([
      "drop table if exists public.shop_product_photos;",
      "drop table if exists public.shop_product_variants;",
      "drop table if exists public.shop_product_options;",
      "drop table if exists public.shop_products;",
      "drop table if exists public.shop_categories;",
      "drop function if exists public.shop_product_photos_guard();",
    ]);
    const created = [...CODE.matchAll(/create (?:table|function) (\w+)/g)].map((m) => m[1]);
    for (const name of created) expect(down.some((l) => l.includes(`public.${name}`)), name).toBe(true);
  });

  it("every table names its tenant, and every child reference is a composite key with tenant_id", () => {
    for (const t of TABLES) expect(table(t)).toMatch(/tenant_id\s+uuid not null/);
    expect(table(SHOP_PRODUCTS_TABLE)).toMatch(/foreign key \(tenant_id, category_id\)\s+references shop_categories \(tenant_id, id\)/);
    for (const t of [SHOP_PRODUCT_OPTIONS_TABLE, SHOP_PRODUCT_VARIANTS_TABLE, SHOP_PRODUCT_PHOTOS_TABLE]) {
      expect(table(t)).toMatch(/foreign key \(tenant_id, product_id\)\s+references shop_products \(tenant_id, id\) on delete cascade/);
    }
    expect(table(SHOP_PRODUCT_VARIANTS_TABLE)).toMatch(/foreign key \(tenant_id, product_id, size_kind, size_option_id\)/);
    expect(table(SHOP_PRODUCT_VARIANTS_TABLE)).toMatch(/foreign key \(tenant_id, product_id, color_kind, color_option_id\)/);
    expect(table(SHOP_PRODUCT_VARIANTS_TABLE)).toMatch(/unique nulls not distinct \(product_id, size_option_id, color_option_id\)/);
  });

  it("tenant scoped: RLS on with owns_tenant, no client grant, service role only", () => {
    for (const t of TABLES) {
      expect(CODE).toMatch(new RegExp(`alter table ${t} enable row level security;`));
      expect(CODE).toMatch(new RegExp(`create policy ${t}_tenant_scoped on ${t} for all\\s+using \\(owns_tenant\\(tenant_id\\)\\) with check \\(owns_tenant\\(tenant_id\\)\\)`));
    }
    expect(CODE).toMatch(/revoke all on table shop_categories, shop_products, shop_product_options, shop_product_variants, shop_product_photos\s+from public, anon, authenticated, service_role;/);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
  });

  it("the limits match the store's", () => {
    expect(table(SHOP_CATEGORIES_TABLE)).toContain(`between 1 and ${CATALOG_LIMITS.categoryName}`);
    expect(table(SHOP_PRODUCTS_TABLE)).toContain(`between 1 and ${CATALOG_LIMITS.productName}`);
    expect(table(SHOP_PRODUCTS_TABLE)).toContain(`length(description) <= ${CATALOG_LIMITS.description}`);
    expect(table(SHOP_PRODUCTS_TABLE)).toContain(`between 0 and ${CATALOG_LIMITS.maxPriceCents}`);
    expect(table(SHOP_PRODUCTS_TABLE)).toContain(`between 1 and ${CATALOG_LIMITS.personalizationLabel}`);
    expect(table(SHOP_PRODUCTS_TABLE)).toContain(`between 1 and ${CATALOG_LIMITS.personalizationMaxLength}`);
    expect(table(SHOP_PRODUCT_OPTIONS_TABLE)).toContain(`between 1 and ${CATALOG_LIMITS.optionValue}`);
    expect(table(SHOP_PRODUCT_VARIANTS_TABLE)).toContain(`between 0 and ${CATALOG_LIMITS.maxStock}`);
    expect(table(SHOP_PRODUCT_VARIANTS_TABLE)).toContain(`{1,${CATALOG_LIMITS.sku}}`);
    expect(CODE).toContain(`>= ${CATALOG_LIMITS.photosPerProduct} then`);
  });

  it("a product photo must be this tenant's owner upload, checked in the guard", () => {
    expect(CODE).toMatch(/m\.tenant_id = new\.tenant_id and m\.license = 'owner_upload'/);
  });

  it("every column the adapter reads or writes exists in the file", () => {
    const columns = [
      "category_id", "name", "description", "copy_source", "base_price_cents", "hidden", "sold_out", "position",
      "personalization_label", "personalization_max_length", "updated_by", "updated_at", "product_id", "kind", "value",
      "size_option_id", "color_option_id", "price_cents", "stock_count", "sku", "media_id",
    ];
    for (const column of columns) {
      expect(ADAPTER, column).toContain(column);
      expect(CODE, column).toMatch(new RegExp(`\\n\\s+${column}\\s+(text|boolean|timestamptz|uuid|integer)`));
    }
  });
});
