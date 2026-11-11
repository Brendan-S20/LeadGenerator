import type { ReactElement, ReactNode } from "react";
import {
  CATALOG_EMPTY,
  CATALOG_HEADING,
  CATALOG_INTRO,
  CATALOG_PERSONALIZE_NOTE,
  CATALOG_PHOTOS_NONE,
  CATALOG_STOCK_NOTE,
  CATALOG_UNAVAILABLE,
  dollars,
  dollarsInput,
  type CatalogMessage,
} from "@/app/_lib/shop/catalog-copy";
import type { CatalogView, PickablePhoto } from "@/app/_lib/shop/catalog";
import { variantField } from "@/app/_lib/shop/catalog-form";
import {
  CATALOG_LIMITS,
  gridCombinations,
  variantKey,
  variantPriceCents,
  variantSoldOut,
  type CatalogCategory,
  type CatalogProduct,
  type ProductOption,
} from "@/lib/providers/db/shop-catalog";

/**
 * The product editor (issue #175), pure renders shared by the owner's
 * /account/shop and the operator's /ops/shop/catalog/<slug>, so a test and
 * the screenshot run render exactly what each sees. Plain forms, no client
 * script. Every form posts an `op`; the owner's go to a server action, the
 * operator's to the named write route with the CSRF token and the slug.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

/** Where the editor's forms post. */
export type CatalogTarget =
  | { readonly kind: "owner"; readonly action: FormAction; readonly base: "/account/shop" }
  | { readonly kind: "ops"; readonly path: "/ops/shop/catalog/act"; readonly csrf: string | null; readonly slug: string; readonly base: string };

export const CATALOG_CSS = `
.catalog{padding:40px 20px 96px}
.catalog header{margin-bottom:20px}
.catalog header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px;color:var(--np-accent)}
.catalog h1{margin:0 0 6px}
.catalog .np-card{margin:0 0 20px}
.catalog .np-h2{margin:0 0 12px}
.cat-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.cat-msg{margin:0 0 16px;padding:10px 12px;border-radius:var(--np-radius-s);border:1.5px solid var(--np-line)}
.cat-msg p{margin:0}
.cat-msg-ok{border-color:var(--np-accent)}
.cat-msg-error{border-color:var(--np-danger)}
.cat-inline{display:inline}
.catalog .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.cat-row-actions{display:flex;flex-wrap:wrap;gap:8px}
.cat-btn{min-height:44px;padding:8px 14px;font-size:14px}
.cat-list{list-style:none;margin:0;padding:0;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.cat-list>li{display:grid;grid-template-columns:1fr auto;gap:10px 16px;align-items:center;padding:14px 16px;border-top:1px solid var(--np-line)}
.cat-list>li:first-child{border-top:0}
.cat-name{font-weight:800;margin:0 0 2px;overflow-wrap:anywhere}
.cat-sub{margin:0;font-size:14px;color:var(--np-ink-muted)}
.cat-badges{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 0}
.cat-badge{display:inline-block;font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:3px 8px;border-radius:var(--np-radius-pill);border:1.5px solid var(--np-edge)}
.cat-badge-off{border-color:var(--np-danger);color:var(--np-danger)}
.cat-add{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-top:14px}
.cat-add .np-field{margin:0;flex:1 1 220px}
.cat-cats>li{grid-template-columns:1fr auto}
.cat-cats form.cat-rename{display:flex;gap:8px;flex-wrap:wrap}
.cat-cats form.cat-rename .np-input{flex:1 1 160px;min-width:0}
.pe-grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
.pe-grid2 .pe-wide{grid-column:1 / -1}
.pe textarea.np-input{min-height:120px;resize:vertical}
.pe select.np-input{appearance:auto}
.pe-check{display:flex;gap:10px;align-items:center;font-weight:700;min-height:44px}
.pe-check input{width:22px;height:22px}
.pe-variants{width:100%;border-collapse:collapse;font-size:15px}
.pe-variants th,.pe-variants td{padding:8px;border-bottom:1px solid var(--np-line);text-align:left;vertical-align:middle}
.pe-variants thead th{font-size:13px;color:var(--np-ink-muted);font-weight:800}
.pe-variants .np-input{min-height:44px;padding:8px 10px}
.pe-variants td.pe-num .np-input{max-width:120px}
.pe-variants td.pe-sku .np-input{max-width:160px}
.pe-variants .pe-size{font-weight:800}
.pe-variants .pe-eff{font-size:13px;color:var(--np-ink-muted)}
.pe-variants tr.pe-first td{border-top:2px solid var(--np-edge)}
.pe-matrix{border-collapse:collapse;margin:0 0 16px;font-size:14px}
.pe-matrix th,.pe-matrix td{border:1px solid var(--np-line);padding:6px 10px;text-align:center}
.pe-matrix td.pe-out{color:var(--np-danger);font-weight:800}
.pe-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;list-style:none;margin:0;padding:0}
.pe-photos label{display:grid;gap:6px;padding:8px;border:1.5px solid var(--np-line);border-radius:var(--np-radius-s);font-size:13px}
.pe-photos img,.pe-photos .pe-ph{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:4px;background:var(--np-surface-alt)}
.pe-photos .pe-ph{display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--np-ink-muted);text-align:center;padding:6px;box-sizing:border-box}
.pe-photos span{display:flex;gap:8px;align-items:center}
.pe-photos input{width:20px;height:20px}
.pe-save{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.pe-flags{display:flex;flex-wrap:wrap;gap:10px}
@media (max-width:820px){
  .pe-variants thead{display:none}
  .pe-variants,.pe-variants tbody,.pe-variants tr,.pe-variants td{display:block;width:100%;box-sizing:border-box}
  .pe-variants tr{padding:10px 0;border-bottom:1px solid var(--np-line)}
  .pe-variants tr.pe-first td{border-top:0}
  .pe-variants td{border:0;padding:4px 0;display:grid;grid-template-columns:110px 1fr;gap:10px;align-items:center}
  .pe-variants td::before{content:attr(data-label);font-size:13px;font-weight:800;color:var(--np-ink-muted)}
  .pe-variants td.pe-num .np-input,.pe-variants td.pe-sku .np-input{max-width:none}
  .pe-variants td.pe-size,.pe-variants td.pe-color{display:inline-block;width:auto;padding:0 8px 4px 0;font-weight:800;font-size:17px}
  .pe-variants td.pe-size::before,.pe-variants td.pe-color::before{content:none}
}
@media (max-width:640px){
  .pe-grid2{grid-template-columns:1fr}
  .cat-list>li{grid-template-columns:1fr}
  .catalog{padding:28px 16px 80px}
}
`;

function Hidden({ target, op, id, from }: { target: CatalogTarget; op: string; id?: string; from?: string }): ReactElement {
  return (
    <>
      <input type="hidden" name="op" value={op} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {from ? <input type="hidden" name="from" value={from} /> : null}
      {target.kind === "ops" ? (
        <>
          <input type="hidden" name="slug" value={target.slug} />
          <input type="hidden" name="csrf" value={target.csrf ?? ""} />
        </>
      ) : null}
    </>
  );
}

/** One form posting `op`. Operator forms render only with a write session (a CSRF token). */
function OpForm({ target, op, id, from, children, className }: { target: CatalogTarget; op: string; id?: string; from?: string; children: ReactNode; className?: string }): ReactElement | null {
  if (target.kind === "ops" && !target.csrf) return null;
  return target.kind === "owner" ? (
    <form action={target.action} className={className ?? "cat-inline"}>
      <Hidden target={target} op={op} id={id} from={from} />
      {children}
    </form>
  ) : (
    <form action={target.path} method="post" className={className ?? "cat-inline"}>
      <Hidden target={target} op={op} id={id} from={from} />
      {children}
    </form>
  );
}

/** The save form, or for a read-only operator session the same fields with nowhere to post. */
function SaveWrap({ target, id, canWrite, children }: { target: CatalogTarget; id?: string; canWrite: boolean; children: ReactNode }): ReactElement | null {
  if (!canWrite) return <div className="pe-form">{children}</div>;
  return (
    <OpForm target={target} op="save" id={id} className="pe-form">
      {children}
    </OpForm>
  );
}

function Message({ message }: { message?: CatalogMessage }): ReactElement | null {
  if (!message) return null;
  return (
    <div className={`cat-msg cat-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
      <p>{message.line}</p>
    </div>
  );
}

/** "$38" or "$38 to $42". */
export function priceRange(product: CatalogProduct): string {
  const prices = product.variants.length ? product.variants.map((v) => variantPriceCents(product, v)) : [product.basePriceCents];
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi ? dollars(lo) : `${dollars(lo)} to ${dollars(hi)}`;
}

const values = (options: readonly ProductOption[], kind: "size" | "color") => options.filter((o) => o.kind === kind).sort((a, b) => a.position - b.position);

function stockLine(product: CatalogProduct): string {
  const tracked = product.variants.filter((v) => v.stockCount !== null);
  const out = product.variants.filter((v) => variantSoldOut(product, v)).length;
  const parts = [`${product.variants.length} ${product.variants.length === 1 ? "variant" : "variants"}`];
  if (tracked.length) parts.push(`stock counted on ${tracked.length}`);
  if (out && !product.soldOut) parts.push(`${out} sold out`);
  return parts.join(", ");
}

export function CatalogListView({
  view,
  target,
  message,
  backHref,
  backLabel,
  title,
}: {
  view: CatalogView;
  target: CatalogTarget;
  message?: CatalogMessage;
  backHref: string;
  backLabel: string;
  title?: string;
}): ReactElement {
  return (
    <main className="catalog np-container-narrow">
      <style>{CATALOG_CSS}</style>
      <header>
        <a href={backHref} className="np-eyebrow">
          {backLabel}
        </a>
        <h1 className="np-h1">{title ?? CATALOG_HEADING}</h1>
        <p className="np-body">{CATALOG_INTRO}</p>
      </header>
      <Message message={message} />
      {view.kind !== "ready" ? (
        <p className="cat-note">{CATALOG_UNAVAILABLE}</p>
      ) : (
        <>
          <section className="np-card" aria-labelledby="cat-products-h">
            <h2 className="np-h2" id="cat-products-h">
              Your products
            </h2>
            {view.catalog.products.length === 0 ? (
              <p className="cat-note">{CATALOG_EMPTY}</p>
            ) : (
              <ul className="cat-list" data-catalog-products="">
                {view.catalog.products.map((p, i) => {
                  const category = view.catalog.categories.find((c) => c.id === p.categoryId);
                  return (
                    <li key={p.id} data-product-id={p.id}>
                      <div>
                        <p className="cat-name">{p.name}</p>
                        <p className="cat-sub">
                          {priceRange(p)}
                          {category ? ` · ${category.name}` : ""} · {stockLine(p)}
                        </p>
                        {p.hidden || p.soldOut || p.personalization ? (
                          <p className="cat-badges">
                            {p.hidden ? <span className="cat-badge cat-badge-off">Hidden</span> : null}
                            {p.soldOut ? <span className="cat-badge cat-badge-off">Sold out</span> : null}
                            {p.personalization ? <span className="cat-badge">Personalized</span> : null}
                          </p>
                        ) : null}
                      </div>
                      <div className="cat-row-actions">
                        <a className="np-btn np-btn-ghost cat-btn" href={`${target.base}/product/${p.id}`}>
                          Edit
                        </a>
                        {i > 0 ? (
                          <OpForm target={target} op="up" id={p.id}>
                            <button type="submit" className="np-btn np-btn-ghost cat-btn" aria-label={`Move ${p.name} up`}>
                              Up
                            </button>
                          </OpForm>
                        ) : null}
                        {i < view.catalog.products.length - 1 ? (
                          <OpForm target={target} op="down" id={p.id}>
                            <button type="submit" className="np-btn np-btn-ghost cat-btn" aria-label={`Move ${p.name} down`}>
                              Down
                            </button>
                          </OpForm>
                        ) : null}
                        <OpForm target={target} op={p.hidden ? "show" : "hide"} id={p.id}>
                          <button type="submit" className="np-btn np-btn-ghost cat-btn">
                            {p.hidden ? "Show" : "Hide"}
                          </button>
                        </OpForm>
                        <OpForm target={target} op={p.soldOut ? "in_stock" : "sold_out"} id={p.id}>
                          <button type="submit" className="np-btn np-btn-ghost cat-btn">
                            {p.soldOut ? "Mark available" : "Mark sold out"}
                          </button>
                        </OpForm>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {target.kind === "owner" || target.csrf ? (
              <p style={{ margin: "16px 0 0" }}>
                <a className="np-btn np-btn-primary" href={`${target.base}/product/new`} data-add-product="">
                  Add a product
                </a>
              </p>
            ) : null}
          </section>
          <CategoriesCard categories={view.catalog.categories} target={target} />
        </>
      )}
    </main>
  );
}

function CategoriesCard({ categories, target }: { categories: readonly CatalogCategory[]; target: CatalogTarget }): ReactElement {
  return (
    <section className="np-card" aria-labelledby="cat-cats-h">
      <h2 className="np-h2" id="cat-cats-h">
        Categories
      </h2>
      <p className="cat-note">Optional. Group products the way a shopper looks for them, like Hoodies or Hats.</p>
      {categories.length ? (
        <ul className="cat-list cat-cats">
          {categories.map((c, i) => (
            <li key={c.id}>
              <OpForm target={target} op="category_save" id={c.id} className="cat-rename">
                <label className="sr-only" htmlFor={`cat-${c.id}`}>
                  Category name
                </label>
                <input id={`cat-${c.id}`} className="np-input" name="name" defaultValue={c.name} maxLength={CATALOG_LIMITS.categoryName} required />
                <button type="submit" className="np-btn np-btn-ghost cat-btn">
                  Rename
                </button>
              </OpForm>
              <div className="cat-row-actions">
                {i > 0 ? (
                  <OpForm target={target} op="category_up" id={c.id}>
                    <button type="submit" className="np-btn np-btn-ghost cat-btn" aria-label={`Move ${c.name} up`}>
                      Up
                    </button>
                  </OpForm>
                ) : null}
                {i < categories.length - 1 ? (
                  <OpForm target={target} op="category_down" id={c.id}>
                    <button type="submit" className="np-btn np-btn-ghost cat-btn" aria-label={`Move ${c.name} down`}>
                      Down
                    </button>
                  </OpForm>
                ) : null}
                <OpForm target={target} op="category_remove" id={c.id}>
                  <button type="submit" className="np-btn np-btn-ghost cat-btn">
                    Remove
                  </button>
                </OpForm>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <OpForm target={target} op="category_save" className="cat-add">
        <div className="np-field">
          <label htmlFor="cat-new">New category</label>
          <input id="cat-new" className="np-input" name="name" maxLength={CATALOG_LIMITS.categoryName} required />
        </div>
        <button type="submit" className="np-btn np-btn-ghost">
          Add category
        </button>
      </OpForm>
    </section>
  );
}

/** The size by color grid, read only, so the whole product reads at a glance: price, and stock or sold out. */
function Matrix({ product }: { product: CatalogProduct }): ReactElement | null {
  const sizes = values(product.options, "size");
  const colors = values(product.options, "color");
  if (!sizes.length || !colors.length) return null;
  return (
    <table className="pe-matrix" aria-label="Sizes by colors">
      <thead>
        <tr>
          <th scope="col">Size</th>
          {colors.map((c) => (
            <th scope="col" key={c.id}>
              {c.value}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sizes.map((s) => (
          <tr key={s.id}>
            <th scope="row">{s.value}</th>
            {colors.map((c) => {
              const v = product.variants.find((x) => x.sizeOptionId === s.id && x.colorOptionId === c.id);
              if (!v) return <td key={c.id}>none</td>;
              const out = variantSoldOut(product, v);
              return (
                <td key={c.id} className={out ? "pe-out" : undefined}>
                  {dollars(variantPriceCents(product, v))}
                  {out ? " sold out" : v.stockCount !== null ? `, ${v.stockCount} left` : ""}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ProductEditorView({
  product,
  categories,
  photos,
  thumb,
  target,
  message,
  notFound = false,
}: {
  product: CatalogProduct | null;
  categories: readonly CatalogCategory[];
  photos: readonly PickablePhoto[];
  /** The thumbnail URL for one of the tenant's photos, or null to show its alt text. */
  thumb: (mediaId: string) => string | null;
  target: CatalogTarget;
  message?: CatalogMessage;
  notFound?: boolean;
}): ReactElement {
  const sizes = product ? values(product.options, "size") : [];
  const colors = product ? values(product.options, "color") : [];
  const combos = gridCombinations(
    sizes.map((s) => s.value),
    colors.map((c) => c.value),
  );
  const byKey = new Map(
    (product?.variants ?? []).map((v) => [
      variantKey(sizes.find((s) => s.id === v.sizeOptionId)?.value ?? null, colors.find((c) => c.id === v.colorOptionId)?.value ?? null),
      v,
    ]),
  );
  const chosen = new Set(product?.photos.map((p) => p.mediaId) ?? []);
  const canWrite = target.kind === "owner" || Boolean(target.csrf);
  return (
    <main className="catalog pe np-container">
      <style>{CATALOG_CSS}</style>
      <header>
        <a href={target.base} className="np-eyebrow">
          Back to products
        </a>
        <h1 className="np-h1">{notFound ? "Product not found" : product ? product.name : "New product"}</h1>
      </header>
      <Message message={message} />
      {notFound ? (
        <p className="cat-note">That product is not in this shop.</p>
      ) : (
        <>
          {product ? <Matrix product={product} /> : null}
          {product ? (
            <div className="pe-flags" style={{ margin: "0 0 20px" }}>
              <OpForm target={target} op={product.hidden ? "show" : "hide"} id={product.id} from="product">
                <button type="submit" className="np-btn np-btn-ghost cat-btn">
                  {product.hidden ? "Show to buyers" : "Hide from buyers"}
                </button>
              </OpForm>
              <OpForm target={target} op={product.soldOut ? "in_stock" : "sold_out"} id={product.id} from="product">
                <button type="submit" className="np-btn np-btn-ghost cat-btn">
                  {product.soldOut ? "Mark available" : "Mark whole product sold out"}
                </button>
              </OpForm>
            </div>
          ) : null}
          <SaveWrap target={target} id={product?.id} canWrite={canWrite}>
            <section className="np-card" aria-labelledby="pe-details-h">
              <h2 className="np-h2" id="pe-details-h">
                Details
              </h2>
              <div className="pe-grid2">
                <div className="np-field pe-wide">
                  <label htmlFor="pe-name">Name</label>
                  <input id="pe-name" className="np-input" name="name" defaultValue={product?.name ?? ""} maxLength={CATALOG_LIMITS.productName} required />
                </div>
                <div className="np-field">
                  <label htmlFor="pe-price">Price, in dollars</label>
                  <input id="pe-price" className="np-input" name="price" inputMode="decimal" defaultValue={product ? dollarsInput(product.basePriceCents) : ""} required />
                  <p className="np-help">Each variant can be priced differently below.</p>
                </div>
                <div className="np-field">
                  <label htmlFor="pe-category">Category</label>
                  <select id="pe-category" className="np-input" name="category" defaultValue={product?.categoryId ?? ""}>
                    <option value="">None</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="np-field pe-wide">
                  <label htmlFor="pe-desc">Description</label>
                  <textarea id="pe-desc" className="np-input" name="description" defaultValue={product?.description ?? ""} maxLength={CATALOG_LIMITS.description} />
                  <p className="np-help">In your own words. Material, fit, how it is made.</p>
                </div>
              </div>
            </section>

            <section className="np-card" aria-labelledby="pe-options-h">
              <h2 className="np-h2" id="pe-options-h">
                Sizes and colors
              </h2>
              <div className="pe-grid2">
                <div className="np-field">
                  <label htmlFor="pe-sizes">Sizes</label>
                  <input id="pe-sizes" className="np-input" name="sizes" defaultValue={sizes.map((s) => s.value).join(", ")} placeholder="S, M, L, XL" />
                </div>
                <div className="np-field">
                  <label htmlFor="pe-colors">Colors</label>
                  <input id="pe-colors" className="np-input" name="colors" defaultValue={colors.map((c) => c.value).join(", ")} placeholder="Black, Navy" />
                </div>
              </div>
              <p className="cat-note">Separate with commas. Save to update the grid below. Leave both blank for a product with one version.</p>
            </section>

            <section className="np-card" aria-labelledby="pe-variants-h">
              <h2 className="np-h2" id="pe-variants-h">
                Price and stock by variant
              </h2>
              <p className="cat-note">{CATALOG_STOCK_NOTE}</p>
              <input type="hidden" name="v_count" value={combos.length} />
              <table className="pe-variants">
                <thead>
                  <tr>
                    <th scope="col">Size</th>
                    <th scope="col">Color</th>
                    <th scope="col">Price</th>
                    <th scope="col">Stock</th>
                    <th scope="col">SKU</th>
                    <th scope="col">Sold out</th>
                  </tr>
                </thead>
                <tbody>
                  {combos.map((combo, i) => {
                    const v = byKey.get(variantKey(combo.size, combo.color));
                    const first = i > 0 && combos[i - 1]!.size !== combo.size;
                    const label = [combo.size, combo.color].filter(Boolean).join(" ") || "Default";
                    return (
                      <tr key={variantKey(combo.size, combo.color)} className={first ? "pe-first" : undefined} data-variant={label}>
                        <td data-label="Size" className="pe-size">
                          {combo.size ?? "One size"}
                          <input type="hidden" name={variantField(i, "size")} value={combo.size ?? ""} />
                        </td>
                        <td data-label="Color" className="pe-color">
                          {combo.color ?? "One color"}
                          <input type="hidden" name={variantField(i, "color")} value={combo.color ?? ""} />
                        </td>
                        <td data-label="Price" className="pe-num">
                          <input
                            className="np-input"
                            name={variantField(i, "price")}
                            inputMode="decimal"
                            aria-label={`Price for ${label}`}
                            defaultValue={dollarsInput(v?.priceCents ?? null)}
                            placeholder={product ? dollarsInput(product.basePriceCents) : "Same"}
                          />
                        </td>
                        <td data-label="Stock" className="pe-num">
                          <input
                            className="np-input"
                            name={variantField(i, "stock")}
                            inputMode="numeric"
                            aria-label={`Stock for ${label}`}
                            defaultValue={v?.stockCount ?? ""}
                            placeholder="Not counted"
                          />
                        </td>
                        <td data-label="SKU" className="pe-sku">
                          <input className="np-input" name={variantField(i, "sku")} aria-label={`SKU for ${label}`} defaultValue={v?.sku ?? ""} maxLength={CATALOG_LIMITS.sku} />
                        </td>
                        <td data-label="Sold out">
                          <input type="checkbox" name={variantField(i, "soldout")} aria-label={`${label} sold out`} defaultChecked={v?.soldOut ?? false} style={{ width: 22, height: 22 }} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className="np-card" aria-labelledby="pe-personal-h">
              <h2 className="np-h2" id="pe-personal-h">
                Personalization
              </h2>
              <p className="cat-note">{CATALOG_PERSONALIZE_NOTE}</p>
              <label className="pe-check">
                <input type="checkbox" name="p_on" defaultChecked={Boolean(product?.personalization)} />
                Buyers can add personalization
              </label>
              <div className="pe-grid2">
                <div className="np-field">
                  <label htmlFor="pe-plabel">What to ask the buyer</label>
                  <input id="pe-plabel" className="np-input" name="p_label" defaultValue={product?.personalization?.label ?? ""} maxLength={CATALOG_LIMITS.personalizationLabel} placeholder="Name to embroider" />
                </div>
                <div className="np-field">
                  <label htmlFor="pe-pmax">Letter limit</label>
                  <input id="pe-pmax" className="np-input" name="p_max" inputMode="numeric" defaultValue={product?.personalization?.maxLength ?? ""} placeholder="12" />
                </div>
              </div>
            </section>

            <section className="np-card" aria-labelledby="pe-photos-h">
              <h2 className="np-h2" id="pe-photos-h">
                Photos
              </h2>
              {photos.length === 0 ? (
                <p className="cat-note">{CATALOG_PHOTOS_NONE}</p>
              ) : (
                <>
                  <p className="cat-note">Pick up to {CATALOG_LIMITS.photosPerProduct} of your approved photos. They show in the order listed here.</p>
                  <ul className="pe-photos">
                    {photos.map((ph) => {
                      const src = thumb(ph.mediaId);
                      return (
                        <li key={ph.mediaId}>
                          <label>
                            {src ? <img src={src} alt={ph.alt} width={140} height={140} loading="lazy" /> : <span className="pe-ph">{ph.alt}</span>}
                            <span>
                              <input type="checkbox" name="photo" value={ph.mediaId} defaultChecked={chosen.has(ph.mediaId)} />
                              Use this photo
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>

            {canWrite ? (
              <div className="pe-save">
                <button type="submit" className="np-btn np-btn-primary np-btn-l" data-save-product="">
                  {product ? "Save product" : "Add product"}
                </button>
              </div>
            ) : (
              <p className="cat-note">Read only: sign in with a write session to edit.</p>
            )}
          </SaveWrap>
          {product && canWrite ? (
            <div style={{ marginTop: 28 }}>
              <OpForm target={target} op="remove" id={product.id}>
                <button type="submit" className="np-btn np-btn-ghost cat-btn" style={{ borderColor: "var(--np-danger)", color: "var(--np-danger)" }}>
                  Remove this product
                </button>
              </OpForm>
            </div>
          ) : null}
        </>
      )}
    </main>
  );
}
