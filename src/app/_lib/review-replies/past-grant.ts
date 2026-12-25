import { z } from "zod";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { CONSENT_GRANTS_TABLE } from "@/app/_lib/gbp/store-postgres";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * Issue #69: whether this owner had drafted replies on before and they were
 * turned off, for the line shown when they turn them back on. A read of
 * `consent_grants` for a `reviews` grant with a `revoked_at`. Outside
 * postgres there is no record to read, so the answer is no.
 */

const Ended = z.object({ id: z.string() });

export async function replyGrantEnded(slug: string): Promise<boolean> {
  if (selectDataBackend() !== "postgres") return false;
  const h = pgHelpersOf(storeDb());
  return h ? replyGrantEndedIn(h, slug) : false;
}

export async function replyGrantEndedIn(h: PgHelpers, slug: string): Promise<boolean> {
  const op = "replyGrants.ended";
  return h.run(op, async () => {
    let tenantId: string;
    try {
      tenantId = await h.tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return false;
      throw error;
    }
    const query = h.client.from(CONSENT_GRANTS_TABLE).select("id").eq("tenant_id", tenantId).eq("class", "reviews").eq("method", "portal_toggle").not("revoked_at", "is", null).limit(1);
    return (await h.rows(op, Ended, query)).length > 0;
  });
}
