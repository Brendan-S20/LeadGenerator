import { validEvent, validReview } from "./publishing";
import type { PublishEventRow, PublishingTable, PublishReviewRow, TenantRow } from "./types";

export interface FakePublishingContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
}

/** `Db.publishing` over two in-memory lists: append-only, like 0032's triggers. */
export function fakePublishing(ctx: FakePublishingContext): { publishing: PublishingTable; count(): number } {
  const reviews: { tenantId: string; row: PublishReviewRow }[] = [];
  const events: { tenantId: string; row: PublishEventRow }[] = [];

  return {
    count: () => reviews.length + events.length,
    publishing: {
      async recordReview(slug, input) {
        const op = "publishing.recordReview";
        const t = ctx.tenantOrThrow(op, slug);
        const r = validReview(op, input);
        const row: PublishReviewRow = {
          slug,
          accountId: r.accountId,
          ownerEmail: r.ownerEmail,
          siteRef: r.siteRef,
          pagesSha256: r.pagesSha256,
          paths: [...r.paths],
          confirmedAt: r.confirmedAt.toISOString(),
        };
        reviews.push({ tenantId: t.id, row });
        return { ...row, paths: [...row.paths] };
      },
      async latestReview(slug) {
        const t = ctx.tenantBySlug(slug);
        if (!t) return null;
        const mine = reviews.filter((r) => r.tenantId === t.id);
        const last = mine[mine.length - 1];
        return last ? { ...last.row, paths: [...last.row.paths] } : null;
      },
      async logEvent(slug, event) {
        const op = "publishing.logEvent";
        const t = ctx.tenantOrThrow(op, slug);
        const e = validEvent(op, event);
        events.push({
          tenantId: t.id,
          row: { slug, action: e.action, result: e.result, actor: e.actor, siteRef: e.siteRef, rules: [...e.rules], at: e.at.toISOString() },
        });
      },
      async latestEvent(slug, action) {
        const t = ctx.tenantBySlug(slug);
        if (!t) return null;
        const mine = events.filter((e) => e.tenantId === t.id && (action === undefined || e.row.action === action));
        const last = mine[mine.length - 1];
        return last ? { ...last.row, rules: [...last.row.rules] } : null;
      },
    },
  };
}
