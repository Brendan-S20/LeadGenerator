import { z } from "zod";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";

/**
 * Issue #11: the one read the release cron needs from `tracking_numbers`
 * (migration 0049, NOT applied in production): the slugs of tenants that hold
 * a live number filed under the main Twilio account. Read-only, service role,
 * no addresses or numbers leave this function: slugs only.
 */

export const TRACKING_NUMBERS_TABLE = "tracking_numbers";
export const DUE_SLUGS_OP = "callTracking.mainAccountSlugs";

const Row = z.object({ tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).length(1)]) });

export async function mainAccountSlugs(h: PgHelpers, mainAccount: string): Promise<string[]> {
  const rows = await h.pageAll(DUE_SLUGS_OP, Row, (from, to) =>
    h.client
      .from(TRACKING_NUMBERS_TABLE)
      .select("id, tenants!inner(slug)")
      .is("released_at", null)
      .eq("provider_account", mainAccount)
      .order("id", { ascending: true })
      .range(from, to),
  );
  return [...new Set(rows.map((r) => (Array.isArray(r.tenants) ? r.tenants[0]!.slug : r.tenants.slug)))].sort();
}
