import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";

/**
 * Issue #68 / #12: a hard daily ceiling on the paid carrier lookup. Each
 * Twilio line-type lookup bills, and anyone can dial a client's number from
 * many caller IDs, so a slot is reserved BEFORE the request goes out.
 *
 * - 25 lookups a day per business, 250 a day across all businesses; the day
 *   is the UTC calendar day.
 * - Every attempt takes a slot, timeouts, errors and null answers included,
 *   and a slot is never given back.
 * - The count is kept by `sms_lookup_reserve` (migration 0085, NOT APPLIED),
 *   one atomic check-and-increment of both counts, so parallel server
 *   instances cannot pass either limit. Files mode counts in memory.
 * - Any refusal or failure (limit reached, no store, a store error) means no
 *   Twilio call, so the line is `unknown` and no text-back leaves.
 * - Only the business slug, the day and a count are kept. Never a number.
 */
export const LOOKUPS_PER_BUSINESS_PER_DAY = 25;
export const LOOKUPS_PER_DAY_OVERALL = 250;

export interface LookupCapStore {
  /** Takes one slot for `slug` on `day` (YYYY-MM-DD, UTC) in both counts, or answers false and takes none. */
  reserve(slug: string, day: string, limits: { readonly perBusiness: number; readonly overall: number }): Promise<boolean>;
}

const LIMITS = { perBusiness: LOOKUPS_PER_BUSINESS_PER_DAY, overall: LOOKUPS_PER_DAY_OVERALL } as const;

export function memoryLookupCap(): LookupCapStore {
  let today = "";
  let total = 0;
  const per = new Map<string, number>();
  return {
    async reserve(slug, day, limits) {
      if (day !== today) {
        today = day;
        total = 0;
        per.clear();
      }
      const own = per.get(slug) ?? 0;
      if (total >= limits.overall || own >= limits.perBusiness) return false;
      total += 1;
      per.set(slug, own + 1);
      return true;
    },
  };
}

export const LOOKUP_RESERVE_RPC = "sms_lookup_reserve";

export function postgresLookupCap(helpers: PgHelpers): LookupCapStore {
  return {
    async reserve(slug, day, limits) {
      const { data } = await helpers.exec(
        "smsLookupCap.reserve",
        helpers.client.rpc(LOOKUP_RESERVE_RPC, { p_scope: slug, p_day: day, p_per_scope: limits.perBusiness, p_total: limits.overall }),
      );
      if (typeof data !== "boolean") throw new Error("lookup cap: unexpected answer");
      return data;
    },
  };
}

let shared: LookupCapStore | null = null;
let override: LookupCapStore | null = null;

/** The counter for this process, or null when none can be had (postgres mode without the shared adapter). Never throws. */
export function lookupCapStore(): LookupCapStore | null {
  if (override) return override;
  if (selectDataBackend() === "postgres") {
    try {
      const helpers = pgHelpersOf(storeDb());
      return helpers ? postgresLookupCap(helpers) : null;
    } catch {
      return null;
    }
  }
  return (shared ??= memoryLookupCap());
}

export function setLookupCapForTests(store: LookupCapStore | null): void {
  override = store;
  shared = null;
}

/**
 * Whether a paid lookup for `slug` may go out now. True only when a slot was
 * taken; false on a limit, a missing store, a bad slug or any error.
 */
export async function reserveLookup(
  slug: string,
  options: { readonly store?: () => LookupCapStore | null; readonly now?: () => number } = {},
): Promise<boolean> {
  try {
    if (typeof slug !== "string" || slug.length < 1 || slug.length > 100 || slug === "*") return false;
    const store = (options.store ?? lookupCapStore)();
    if (!store) return false;
    const day = new Date((options.now ?? Date.now)()).toISOString().slice(0, 10);
    return (await store.reserve(slug, day, LIMITS)) === true;
  } catch {
    return false;
  }
}
