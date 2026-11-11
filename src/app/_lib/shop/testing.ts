import type { ProductDraft } from "@/lib/providers/db/shop-catalog";

/**
 * Tests and the screenshot script only: the hoodie from issue #175's done
 * criteria. 4 sizes by 3 colors, XL priced higher than the rest, stock set on
 * two variants (Small Black has 5, Medium Navy is at 0), a personalization
 * field. Fictional product, no real business. Never imported by app code.
 */

export const HOODIE_SIZES = ["S", "M", "L", "XL"] as const;
export const HOODIE_COLORS = ["Black", "Heather Gray", "Navy"] as const;
export const HOODIE_BASE_CENTS = 3800;
export const HOODIE_XL_CENTS = 4200;

export function hoodieDraft(over: Partial<ProductDraft> = {}): ProductDraft {
  return {
    categoryId: null,
    name: "Club hoodie",
    description: "Midweight cotton fleece with a kangaroo pocket. Embroidered on the left chest in our shop.",
    copySource: "owner",
    basePriceCents: HOODIE_BASE_CENTS,
    personalization: { label: "Name to embroider", maxLength: 12 },
    sizes: [...HOODIE_SIZES],
    colors: [...HOODIE_COLORS],
    variants: [
      ...HOODIE_COLORS.map((color) => ({ size: "XL", color, priceCents: HOODIE_XL_CENTS, stockCount: null, sku: null, soldOut: false })),
      { size: "S", color: "Black", priceCents: null, stockCount: 5, sku: "HOOD-S-BLK", soldOut: false },
      { size: "M", color: "Navy", priceCents: null, stockCount: 0, sku: "HOOD-M-NVY", soldOut: false },
    ],
    photoMediaIds: [],
    ...over,
  };
}

/** The hoodie as the editor's form posts it, field for field. */
export function hoodieForm(over: Record<string, string> = {}, photos: readonly string[] = []): FormData {
  const f = new FormData();
  const fields: Record<string, string> = {
    op: "save",
    name: "Club hoodie",
    price: "38",
    category: "",
    description: "Midweight cotton fleece with a kangaroo pocket.",
    sizes: HOODIE_SIZES.join(", "),
    colors: HOODIE_COLORS.join(", "),
    p_on: "on",
    p_label: "Name to embroider",
    p_max: "12",
  };
  let i = 0;
  for (const size of HOODIE_SIZES) {
    for (const color of HOODIE_COLORS) {
      fields[`v${i}_size`] = size;
      fields[`v${i}_color`] = color;
      fields[`v${i}_price`] = size === "XL" ? "42" : "";
      fields[`v${i}_stock`] = size === "S" && color === "Black" ? "5" : size === "M" && color === "Navy" ? "0" : "";
      fields[`v${i}_sku`] = "";
      i++;
    }
  }
  fields.v_count = String(i);
  for (const [k, v] of Object.entries({ ...fields, ...over })) f.set(k, v);
  for (const p of photos) f.append("photo", p);
  return f;
}
