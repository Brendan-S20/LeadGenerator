import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { ShopCatalogLink } from "../shop-catalog-link";
import { CatalogListView, ProductEditorView, type CatalogTarget } from "./editor";

/** Issue #175: what the owner and the operator see, rendered as Next renders it. */

const owner: CatalogTarget = { kind: "owner", action: async () => {}, base: "/account/shop" };
const ops = (csrf: string | null): CatalogTarget => ({ kind: "ops", path: "/ops/shop/catalog/act", csrf, slug: "alpha-apparel", base: "/ops/shop/catalog/alpha-apparel" });
const ACT = { by: "owner", at: new Date("2026-11-10T12:00:00.000Z") };
const DASH = String.fromCharCode(0x2014);

async function hoodie() {
  const store = memoryCatalogStore();
  const cat = await store.saveCategory("alpha-apparel", { name: "Hoodies" });
  const product = await store.saveProduct("alpha-apparel", hoodieDraft({ categoryId: cat.id }), ACT);
  return { store, cat, product };
}

describe("the product editor", () => {
  it("the hoodie's editor shows 12 variant rows, the XL override, the two stock counts and the size by color grid", async () => {
    const { cat, product } = await hoodie();
    const html = renderToStaticMarkup(h(ProductEditorView, { product, categories: [cat], photos: [], thumb: () => null, target: owner }));
    expect(html.match(/data-variant="/g)).toHaveLength(12);
    expect(html).toContain('name="v_count" value="12"');
    const value = (label: string) => new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0].match(/ value="([^"]*)"/)?.[1] ?? "";
    for (const color of ["Black", "Heather Gray", "Navy"]) {
      expect(value(`Price for XL ${color}`)).toBe("42");
      expect(value(`Price for M ${color}`)).toBe("");
    }
    expect(value("Stock for S Black")).toBe("5");
    expect(value("Stock for M Navy")).toBe("0");
    expect(value("Stock for L Black")).toBe("");
    expect(html).toContain('aria-label="Sizes by colors"');
    expect(html).toContain("$38, 5 left");
    expect(html).toContain("$38 sold out");
    expect(html).toContain('value="Name to embroider"');
    expect(html).toContain('value="12"');
    expect(html).not.toContain(DASH);
  });

  it("the list shows the price range, category, stock line and the row actions", async () => {
    const { store } = await hoodie();
    const html = renderToStaticMarkup(
      h(CatalogListView, { view: { kind: "ready", catalog: await store.catalog("alpha-apparel") }, target: owner, backHref: "/account", backLabel: "Back" }),
    );
    expect(html).toContain("$38 to $42 · Hoodies · 12 variants, stock counted on 2, 1 sold out");
    expect(html).toContain("Personalized");
    for (const label of ["Edit", "Hide", "Mark sold out", "Add a product", "Add category"]) expect(html).toContain(label);
  });

  it("the operator's forms post to the named write route with the CSRF token and slug; a read-only session gets no form", async () => {
    const { store, cat, product } = await hoodie();
    const view = { kind: "ready" as const, catalog: await store.catalog("alpha-apparel") };
    const write = renderToStaticMarkup(h(CatalogListView, { view, target: ops("tok"), backHref: "/ops", backLabel: "Back" }));
    expect(write).toContain('action="/ops/shop/catalog/act" method="post"');
    expect(write).toContain('name="csrf" value="tok"');
    expect(write).toContain('name="slug" value="alpha-apparel"');
    const read = renderToStaticMarkup(h(ProductEditorView, { product, categories: [cat], photos: [], thumb: () => null, target: ops(null) }));
    expect(read).not.toContain("<form");
    expect(read).toContain("Read only");
  });

  it("the /account link renders nothing while SHOP_ENABLED is off", () => {
    expect(renderToStaticMarkup(h(ShopCatalogLink, { enabled: false }))).toBe("");
    expect(renderToStaticMarkup(h(ShopCatalogLink, { enabled: true }))).toContain('href="/account/shop"');
  });
});
