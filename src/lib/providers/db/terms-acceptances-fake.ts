import { validAcceptance } from "./terms-acceptances";
import type { TenantRow, TermsAcceptanceRow, TermsAcceptancesTable } from "./types";

export interface FakeTermsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
}

/** `Db.termsAcceptances` over one in-memory list: append-only, one row per session, like 0036. */
export function fakeTermsAcceptances(ctx: FakeTermsContext): { termsAcceptances: TermsAcceptancesTable; count(): number } {
  const rows: { tenantId: string; row: TermsAcceptanceRow }[] = [];
  return {
    count: () => rows.length,
    termsAcceptances: {
      async record(slug, input) {
        const op = "termsAcceptances.record";
        const t = ctx.tenantOrThrow(op, slug);
        const a = validAcceptance(op, input);
        if (rows.some((r) => r.row.sessionId === a.sessionId)) return;
        rows.push({
          tenantId: t.id,
          row: { slug, sessionId: a.sessionId, termsOfService: a.termsOfService, acceptedAt: a.acceptedAt.toISOString(), termsVersion: a.termsVersion, live: a.live },
        });
      },
      async latest(slug) {
        const t = ctx.tenantBySlug(slug);
        if (!t) return null;
        const mine = rows.filter((r) => r.tenantId === t.id);
        const last = mine[mine.length - 1];
        return last ? { ...last.row } : null;
      },
    },
  };
}
