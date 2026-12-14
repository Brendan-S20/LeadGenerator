import { z } from "zod";
import type { PgHelpers } from "./photos-postgres";

/**
 * Reads `subscription_plan_changes` (0077, NOT APPLIED) for the period close.
 * Nothing writes the table yet, so a tenant has no rows and its period
 * records nothing. An unknown tenant or a failed read throws.
 */

const Row = z.object({ tier: z.enum(["foundation", "growth", "command"]), effective_at: z.string() });

export async function readPlanChanges(h: PgHelpers, slug: string): Promise<{ at: string; tier: z.infer<typeof Row>["tier"] }[]> {
  const op = "planChanges.read";
  const tenantId = await h.tenantIdFor(op, slug);
  const found = await h.rows(op, Row, h.client.from("subscription_plan_changes").select("tier, effective_at").eq("tenant_id", tenantId));
  return found.map((r) => ({ at: r.effective_at, tier: r.tier }));
}
