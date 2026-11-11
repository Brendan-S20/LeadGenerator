import { CatalogError, type CopySource, type ProductDraft, type VariantDraft } from "@/lib/providers/db/shop-catalog";

/**
 * The product editor's form, read into a `ProductDraft` (issue #175). Plain
 * form posts: no client script. Numbers that do not parse are refused with
 * the matching problem, never guessed. The copy source is always "owner"
 * here: the editor is the owner (or the operator, for the owner) typing.
 */

/** FormData (a server action) or URLSearchParams (the /ops write route). */
export interface FormLike {
  get(name: string): unknown;
  getAll(name: string): unknown[];
}

const text = (form: FormLike, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

/** "38", "38.5", "$38.50", "1,200" to cents; blank to null; anything else throws `problem`. */
export function parseDollars(raw: string, problem: "price" | "variant_price"): number | null {
  const t = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) throw new CatalogError(problem);
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** A whole number or blank (null); anything else throws `problem`. */
export function parseCount(raw: string, problem: "variant_stock" | "personalization"): number | null {
  const t = raw.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d{1,6}$/.test(t)) throw new CatalogError(problem);
  return Number(t);
}

/** "S, M, L" to ["S", "M", "L"]. Commas or new lines separate; blanks drop. */
export function parseList(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export const VARIANT_FIELDS = ["size", "color", "price", "stock", "sku", "soldout"] as const;
export const variantField = (i: number, f: (typeof VARIANT_FIELDS)[number]) => `v${i}_${f}`;
export const MAX_VARIANT_ROWS = 144;

export function draftFromForm(form: FormLike, copySource: CopySource = "owner"): ProductDraft {
  const id = text(form, "id").trim();
  const category = text(form, "category").trim();
  const base = parseDollars(text(form, "price"), "price");
  if (base === null) throw new CatalogError("price");
  const personalize = text(form, "p_on") === "on";
  const maxLength = personalize ? parseCount(text(form, "p_max"), "personalization") : null;
  if (personalize && maxLength === null) throw new CatalogError("personalization");
  const rows = Math.min(Number.parseInt(text(form, "v_count"), 10) || 0, MAX_VARIANT_ROWS);
  const variants: VariantDraft[] = [];
  for (let i = 0; i < rows; i++) {
    const size = text(form, variantField(i, "size")).trim();
    const color = text(form, variantField(i, "color")).trim();
    variants.push({
      size: size || null,
      color: color || null,
      priceCents: parseDollars(text(form, variantField(i, "price")), "variant_price"),
      stockCount: parseCount(text(form, variantField(i, "stock")), "variant_stock"),
      sku: text(form, variantField(i, "sku")).trim() || null,
      soldOut: text(form, variantField(i, "soldout")) === "on",
    });
  }
  return {
    ...(id ? { id } : {}),
    categoryId: category || null,
    name: text(form, "name"),
    description: text(form, "description"),
    copySource,
    basePriceCents: base,
    personalization: personalize ? { label: text(form, "p_label"), maxLength: maxLength! } : null,
    sizes: parseList(text(form, "sizes")),
    colors: parseList(text(form, "colors")),
    variants,
    photoMediaIds: form.getAll("photo").filter((v): v is string => typeof v === "string" && v !== ""),
  };
}
