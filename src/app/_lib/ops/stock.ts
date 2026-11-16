import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { PEXELS_PROVIDER_LINK, type StockAttributionLink } from "@/lib/providers/stock";
import { PACK_IDS, PACKS, type PackId } from "@/lib/industry/packs";
import { eligibleStockSubjects } from "@/lib/industry/stock-subjects";
import {
  STOCK_PHOTO_STATUSES,
  stockTablesFrom,
  type StockPhotoRow,
  type StockPhotoStatus,
  type StockTables,
} from "@/app/_lib/media/stock-tables";

/**
 * The stock library, as `/ops/stock` shows it. ADR-0020 decision 3, INV-29
 * bounds 6 and 7, INV-28 clause 5.
 *
 * A reader. The library's only writes are the operator CLI's (`npm run stock
 * -- approve|reject|withdraw`), never this console: INV-28 keeps sign-in and
 * sign-out the only writes under `/ops`, so approval is CLI-only by design.
 *
 * The library is not tenant data, so listing it whole is not a cross-tenant
 * read. The tenant rows copied from a library photo are, which is why
 * `tenantsUsingStockPhotoForOps` lives here, behind the ops fence
 * (`fence.test.ts` reserves `listForOps`), and the CLI's withdraw reaches it
 * through this module rather than calling the table itself.
 */

export interface StockSubjectView {
  readonly id: string;
  readonly query: string;
  readonly alt: string;
  /** What the reviewer must still refuse in a result (bound 7), from the allowlist. */
  readonly rejectIf: string;
  readonly photos: readonly StockPhotoRow[];
}

export interface StockPackView {
  readonly pack: PackId;
  readonly label: string;
  /** The trades an approval attests bound 3 for. */
  readonly examples: readonly string[];
  readonly subjects: readonly StockSubjectView[];
}

export type StockLibraryView =
  | { readonly state: "files"; readonly providerLink: StockAttributionLink }
  | {
      readonly state: "ready";
      readonly providerLink: StockAttributionLink;
      readonly counts: Readonly<Record<StockPhotoStatus, number>>;
      readonly total: number;
      readonly packs: readonly StockPackView[];
      /** Rows whose pack or subject is no longer on the atmosphere allowlist. Never approvable (the CLI refuses). */
      readonly offList: readonly StockPhotoRow[];
    };

export interface StockLoaderDeps {
  readonly backend?: DataBackend;
  readonly tables?: StockTables;
}

function resolveTables(deps: StockLoaderDeps): StockTables | "files" {
  if (deps.tables) return deps.tables;
  if ((deps.backend ?? selectDataBackend()) === "files") return "files";
  return stockTablesFrom(storeDb());
}

export async function loadStockLibraryForOps(deps: StockLoaderDeps = {}): Promise<StockLibraryView> {
  const providerLink = PEXELS_PROVIDER_LINK;
  const tables = resolveTables(deps);
  if (tables === "files") return { state: "files", providerLink };

  const rows = await tables.stockPhotos.listAll();
  const counts = Object.fromEntries(STOCK_PHOTO_STATUSES.map((s) => [s, 0])) as Record<StockPhotoStatus, number>;
  for (const row of rows) counts[row.status] += 1;

  const placed = new Set<string>();
  const packs: StockPackView[] = PACK_IDS.map((pack) => {
    const subjects = eligibleStockSubjects(pack, "atmosphere").map((subject) => {
      const photos = rows.filter((r) => r.pack === pack && r.subjectId === subject.id);
      for (const p of photos) placed.add(p.id);
      return { id: subject.id, query: subject.query, alt: subject.alt, rejectIf: subject.rejectIf, photos };
    });
    return { pack, label: PACKS[pack].label, examples: PACKS[pack].examples, subjects };
  });

  return {
    state: "ready",
    providerLink,
    counts,
    total: rows.length,
    packs,
    offList: rows.filter((r) => !placed.has(r.id)),
  };
}

/**
 * The tenants whose `media` rows were copied from this library photo, by slug,
 * sorted. INV-29 P3's seed: the withdraw verb prints these so each site's
 * re-dress drops the photo.
 */
export async function tenantsUsingStockPhotoForOps(tables: StockTables, stockPhotoId: string): Promise<string[]> {
  const rows = await tables.stockMedia.listForOps({ stockPhotoId });
  return [...new Set(rows.map((r) => r.slug))].sort();
}

/**
 * Issue #171: the businesses one stock photo is placed on, for the review
 * view's "where it is used", or null when the library is not in this backend
 * (files mode) or the read failed. Through the same fenced cross-tenant read
 * the withdraw uses.
 */
export async function loadStockUsageForOps(stockPhotoId: string, deps: StockLoaderDeps = {}): Promise<string[] | null> {
  const tables = resolveTables(deps);
  if (tables === "files") return null;
  try {
    return await tenantsUsingStockPhotoForOps(tables, stockPhotoId);
  } catch {
    return null;
  }
}
