import type { CatalogRefusal } from "./catalog";

/**
 * Fixed copy for the product editor (issue #175). Every refusal travels in a
 * redirect as a code and shows one plain sentence from here, never text from
 * the request.
 */

export const CATALOG_HEADING = "Products";
export const CATALOG_INTRO =
  "Add what you sell, with sizes, colors and photos. Nothing here is on your site yet: the store opens later, and you check it before it does.";
export const CATALOG_UNAVAILABLE = "The product list is not available right now. Nothing you saved is lost.";
export const CATALOG_EMPTY = "No products yet. Add your first one below.";
export const CATALOG_PHOTOS_NONE =
  "No approved photos yet. Send product photos through your photo link; once we approve them they show here to pick from.";
export const CATALOG_STOCK_NOTE =
  "Leave stock blank if you do not count it. A count goes down only when an order is paid, and a variant at 0 shows as sold out.";
export const CATALOG_PERSONALIZE_NOTE = 'For example "Name to embroider" up to 12 letters. Leave it off if the product is not personalized.';

export const CATALOG_SAVED: Readonly<Record<string, string>> = {
  saved: "Saved.",
  created: "Product added.",
  hidden: "Hidden. Buyers will not see it.",
  shown: "Shown again.",
  sold_out: "Marked sold out.",
  in_stock: "Marked available.",
  moved: "Order updated.",
  removed: "Product removed. Its photos stay in your account.",
  category_saved: "Category saved.",
  category_removed: "Category removed. Its products stay, with no category.",
};

export const CATALOG_REFUSED: Readonly<Record<CatalogRefusal, string>> = {
  disabled: "The store is not open yet.",
  unavailable: CATALOG_UNAVAILABLE,
  name: "Give the product a name, up to 120 characters on one line.",
  description: "Keep the description under 2,000 characters.",
  price: "Enter the price in dollars, like 38 or 38.50, up to $100,000.",
  category: "That category is not one of yours. Pick another or leave it blank.",
  option_value: "Sizes and colors are short words or phrases, up to 40 characters each, separated by commas.",
  option_duplicate: "A size or color is listed twice.",
  too_many_values: "Up to 12 sizes and 12 colors per product.",
  variant_price: "A variant price is in dollars, like 42 or 42.50, or blank to use the product price.",
  variant_stock: "Stock is a whole number from 0 to 100,000, or blank if you do not count it.",
  sku: "A SKU uses letters, numbers, dots, dashes or underscores, up to 64 characters.",
  sku_taken: "That SKU is already used on another variant.",
  personalization: "Personalization needs a short label and a letter limit from 1 to 100.",
  photos: "One of the photos is not available. Pick from your approved photos.",
  too_many_products: "You have reached 500 products.",
  too_many_categories: "You have reached 30 categories.",
  category_name: "Give the category a name, up to 60 characters.",
  category_taken: "You already have a category with that name.",
  not_found: "That product or category is not in your shop.",
  model_copy: "The suggested wording made a claim your confirmed details do not support, so it was not saved.",
};

export type CatalogMessage = { readonly tone: "ok" | "error"; readonly line: string };

/** The line for `?catalog=`, from fixed copy only. */
export function catalogMessage(value: string | undefined): CatalogMessage | undefined {
  if (!value) return undefined;
  if (Object.prototype.hasOwnProperty.call(CATALOG_SAVED, value)) return { tone: "ok", line: CATALOG_SAVED[value]! };
  if (Object.prototype.hasOwnProperty.call(CATALOG_REFUSED, value)) return { tone: "error", line: CATALOG_REFUSED[value as CatalogRefusal] };
  return undefined;
}

/** Cents as the owner reads them: "$38" or "$38.50". */
export function dollars(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = cents % 100;
  return `$${whole.toLocaleString("en-US")}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

/** Cents as an input value: "38" or "38.50". */
export function dollarsInput(cents: number | null): string {
  if (cents === null) return "";
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
