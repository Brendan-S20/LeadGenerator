import { isCatalogError, isCatalogId } from "@/lib/providers/db/shop-catalog";
import {
  moveCategory,
  moveProduct,
  removeCategory,
  removeProduct,
  saveCategory,
  saveProduct,
  setProductFlags,
  type CatalogRefusal,
  type CatalogResult,
  type SaveDeps,
} from "./catalog";
import { draftFromForm, type FormLike } from "./catalog-form";
import { onProductCreated } from "@/app/_lib/social/triggers";

/**
 * One catalog act from a posted form (issue #175), shared by the owner's
 * server action (/account/shop) and the operator's write route
 * (/ops/shop/catalog/act). The caller decides the tenant (the session's slug,
 * or the slug an operator opened) and the actor; this reads only the form's
 * `op` and its fields, and returns a fixed result code for the redirect.
 */

export const CATALOG_OPS = [
  "save",
  "hide",
  "show",
  "sold_out",
  "in_stock",
  "up",
  "down",
  "remove",
  "category_save",
  "category_up",
  "category_down",
  "category_remove",
] as const;
export type CatalogOp = (typeof CATALOG_OPS)[number];

export const isCatalogOp = (v: unknown): v is CatalogOp => typeof v === "string" && (CATALOG_OPS as readonly string[]).includes(v);

export interface CatalogOutcome {
  readonly op: CatalogOp;
  /** A key of CATALOG_SAVED or CATALOG_REFUSED. */
  readonly code: string;
  readonly ok: boolean;
  /** Where to go back to: a product's editor, or the list. */
  readonly productId: string | null;
}

const field = (form: FormLike, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

const DONE: Record<CatalogOp, string> = {
  save: "saved",
  hide: "hidden",
  show: "shown",
  sold_out: "sold_out",
  in_stock: "in_stock",
  up: "moved",
  down: "moved",
  remove: "removed",
  category_save: "category_saved",
  category_up: "moved",
  category_down: "moved",
  category_remove: "category_removed",
};

export async function applyCatalogOp(slug: string, op: CatalogOp, form: FormLike, actor: string, deps: SaveDeps): Promise<CatalogOutcome> {
  const act = { by: actor, at: deps.now ?? new Date() };
  const id = field(form, "id").trim();
  const back = (result: CatalogResult<unknown>, productId: string | null, created = false): CatalogOutcome => ({
    op,
    ok: result.ok,
    code: result.ok ? (created ? "created" : DONE[op]) : result.reason,
    productId,
  });
  const fail = (reason: CatalogRefusal, productId: string | null): CatalogOutcome => ({ op, ok: false, code: reason, productId });

  switch (op) {
    case "save": {
      let draft;
      try {
        draft = draftFromForm(form, "owner");
      } catch (error) {
        if (isCatalogError(error)) return fail(error.problem, id || null);
        throw error;
      }
      const result = await saveProduct(slug, draft, act, deps);
      // Issue #180: a new product gets a draft social post per connected account. Never fails the save.
      if (result.ok && !id) await onProductCreated(slug, result.value);
      return back(result, result.ok ? result.value.id : id || null, result.ok && !id);
    }
    case "hide":
    case "show":
      return back(await setProductFlags(slug, id, { hidden: op === "hide" }, act, deps), field(form, "from") === "product" ? id : null);
    case "sold_out":
    case "in_stock":
      return back(await setProductFlags(slug, id, { soldOut: op === "sold_out" }, act, deps), field(form, "from") === "product" ? id : null);
    case "up":
    case "down":
      return back(await moveProduct(slug, id, op, deps), null);
    case "remove":
      return back(await removeProduct(slug, id, deps), null);
    case "category_save":
      return back(await saveCategory(slug, { ...(id ? { id } : {}), name: field(form, "name") }, deps), null);
    case "category_up":
    case "category_down":
      return back(await moveCategory(slug, id, op === "category_up" ? "up" : "down", deps), null);
    case "category_remove":
      return back(await removeCategory(slug, id, deps), null);
  }
}

/** The editor's paths under a base: the list, a product, or a new product. */
export function catalogPath(base: string, outcome: Pick<CatalogOutcome, "code" | "productId" | "op" | "ok">): string {
  const q = `?catalog=${encodeURIComponent(outcome.code)}`;
  if (outcome.productId && isCatalogId(outcome.productId)) return `${base}/product/${outcome.productId}${q}`;
  if (outcome.op === "save" && !outcome.ok) return `${base}/product/new${q}`;
  return `${base}${q}`;
}
