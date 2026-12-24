import { z } from "zod";
import type { PgHelpers } from "./photos-postgres";

/**
 * `subscription_plan_changes` (0077, NOT APPLIED): written from billing
 * events behind `PLAN_CHANGE_RECORD_LIVE`, read by the period close. A tenant
 * with no rows has its period record nothing. An unknown tenant or a failed
 * read or write throws.
 */

const Row = z.object({ tier: z.enum(["foundation", "growth", "command"]), effective_at: z.string() });

export async function readPlanChanges(h: PgHelpers, slug: string): Promise<{ at: string; tier: z.infer<typeof Row>["tier"] }[]> {
  const op = "planChanges.read";
  const tenantId = await h.tenantIdFor(op, slug);
  const found = await h.rows(op, Row, h.client.from("subscription_plan_changes").select("tier, effective_at").eq("tenant_id", tenantId));
  return found.map((r) => ({ at: r.effective_at, tier: r.tier }));
}

/** One row per plan held from a moment. A redelivered event adds nothing; rows are never edited. */
export async function recordPlanChange(h: PgHelpers, slug: string, change: { readonly tier: z.infer<typeof Row>["tier"]; readonly at: Date }): Promise<void> {
  const op = "planChanges.record";
  const tenantId = await h.tenantIdFor(op, slug);
  const row = { tenant_id: tenantId, tier: change.tier, effective_at: change.at.toISOString() };
  await h.exec(op, h.client.from("subscription_plan_changes").upsert(row, { onConflict: "tenant_id,effective_at", ignoreDuplicates: true }));
}
