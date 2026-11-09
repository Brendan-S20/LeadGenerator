import { INTAKE_TRADES } from "@/app/_lib/intake/schema";
import type { PackId } from "@/lib/industry/packs";

/**
 * Issue #125, open point 4: `tenants.vertical` is free text, so the directory
 * does not read a trade from it. The owner picks the trade when opting in,
 * from the same list the /start form offers (`INTAKE_TRADES`), and
 * `directory_listings.trade` stores the id. `tradeForVertical` only suggests a
 * default for that choice.
 */

export interface DirectoryTrade {
  readonly id: string;
  readonly label: string;
  readonly pack: PackId;
}

export const DIRECTORY_TRADES: readonly DirectoryTrade[] = INTAKE_TRADES.map((t) => ({ id: t.id, label: t.label, pack: t.pack }));

export const DIRECTORY_TRADE_IDS: readonly string[] = DIRECTORY_TRADES.map((t) => t.id);

export function isDirectoryTrade(value: unknown): value is string {
  return typeof value === "string" && DIRECTORY_TRADE_IDS.includes(value);
}

export function directoryTrade(id: string): DirectoryTrade | null {
  return DIRECTORY_TRADES.find((t) => t.id === id) ?? null;
}

/**
 * The trade a free-text vertical most plainly names, or null. Exact id, exact
 * label, or the vertical naming the id as a word ("Roofing contractor" is
 * roofing). Never a guess beyond that: the owner confirms the trade.
 */
export function tradeForVertical(vertical: string | null | undefined): string | null {
  if (!vertical) return null;
  const v = vertical.trim().toLowerCase();
  if (v.length === 0) return null;
  for (const t of DIRECTORY_TRADES) if (v === t.id || v === t.label.toLowerCase()) return t.id;
  for (const t of DIRECTORY_TRADES) {
    const word = t.id.replace(/_/g, " ");
    if (new RegExp(`\\b${word}\\b`).test(v.replace(/_/g, " "))) return t.id;
  }
  return null;
}

/** A city name as a path segment: lowercase words joined by hyphens. */
export function citySlug(city: string): string {
  return city
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const CITY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ZIP = /^\d{5}$/;
