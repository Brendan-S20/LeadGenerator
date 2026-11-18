import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { takedownStore } from "@/app/_lib/takedown/store";
import { holdsStore, openHoldOn } from "@/app/_lib/takedown/holds";
import { overdueLabel, overdueTakedowns } from "@/app/_lib/takedown/deadline";
import type { SitePhotoHoldRow, SitePhotoHoldsTable, TakedownRequestRow, TakedownRequestsTable } from "@/lib/providers/db";
import type { AttentionGroup } from "./dashboard";
import { etDay } from "./et-time";
import type { MediaKind } from "./work-queue";

/**
 * Issue #98, item 5: the operator's queue of take-down requests, open first.
 * The one caller of the table's cross-tenant `listForOps`, behind the
 * operator gate (ADR-0017's fence). Requester contact is shown to ops only,
 * so ops can reply; it never leaves this view.
 */
export async function listOpsTakedowns(store: () => TakedownRequestsTable = takedownStore): Promise<TakedownRequestRow[]> {
  return store().listForOps();
}

/**
 * Issue #41: open take-down requests past the 1 business day deadline the
 * prospect notice promises, as a needs-attention group for the overview.
 * Each row points at the prospect page, where Take offline honors it. A
 * read that fails is a problem the operator sees, never an empty group.
 */
export async function takedownsOverdueGroup(
  now: Date,
  read: () => Promise<readonly TakedownRequestRow[]> = listOpsTakedowns,
  readHolds: () => Promise<readonly SitePhotoHoldRow[]> = listOpsHolds,
): Promise<AttentionGroup> {
  let rows: readonly TakedownRequestRow[];
  let holds: readonly SitePhotoHoldRow[] = [];
  try {
    rows = await read();
    // Issue #257: a hold read that fails only drops the "(photo held)" mark.
    holds = await readHolds().catch(() => []);
  } catch (err) {
    const reason = err instanceof Error ? err.name : "Error";
    return { modeled: true, rows: [], problem: `The take-down queue could not be read (${reason}), so overdue requests cannot be listed.` };
  }
  const manual = overdueTakedowns(
    holds.filter((h) => h.requestId === null && h.releasedAt === null).map((h) => ({ ...h, receivedAt: h.heldAt, resolvedAt: null })),
    now,
  ).map((h) => ({
    slug: h.slug,
    primary: h.slug,
    secondary: `Photo held by ops, held ${etDay(Date.parse(h.heldAt))}: remove it for good or restore it within 1 business day. (photo held)`,
    at: h.heldAt,
    href: "/ops/work",
    hrefLabel: "open the Work queue",
    cli: "Remove for good or Restore, in the Work queue",
    openFor: overdueLabel({ receivedAt: h.heldAt }, now),
  }));
  return {
    modeled: true,
    rows: [...overdueTakedowns(rows, now).map((r) => ({
      slug: r.slug,
      primary: r.slug,
      // Issue #257: the received date is the Eastern calendar day (#250), and a held photo says so.
      secondary: `Take-down request from ${r.relationship === "owner" ? "the owner" : r.relationship === "staff" ? "someone who works there" : "someone else"}, received ${etDay(Date.parse(r.receivedAt))}: the notice promises removal within 1 business day.${openHoldOn(holds, r.slug, r.mediaId) ? " (photo held)" : ""}`,
      at: r.receivedAt,
      href: `/ops/prospects/${r.slug}`,
      hrefLabel: "open the business",
      cli: "Take offline with the business's request as the reason, on the prospect page",
      openFor: overdueLabel(r, now),
    })), ...manual],
  };
}

/** Issue #257: every photo hold, open first. Ops only, behind the operator gate. */
export async function listOpsHolds(store: () => SitePhotoHoldsTable = holdsStore): Promise<SitePhotoHoldRow[]> {
  return store().listForOps();
}

/**
 * Issue #257: where each photo named by an open request lives, for Remove
 * for good: an owner upload goes to the owner withdraw, a stock copy to the
 * stock library withdraw. A photo found in neither is left out (no link).
 * Never throws.
 */
export async function mediaKindsFor(rows: readonly TakedownRequestRow[], holds: readonly SitePhotoHoldRow[] = []): Promise<ReadonlyMap<string, MediaKind>> {
  const out = new Map<string, MediaKind>();
  const named = [
    ...rows.filter((r) => r.resolvedAt === null && r.mediaId !== null),
    ...holds.filter((h) => h.releasedAt === null).map((h) => ({ slug: h.slug, mediaId: h.mediaId })),
  ];
  if (named.length === 0) return out;
  try {
    const { photoTablesFor } = await import("@/app/_lib/photos/wiring");
    const owner = photoTablesFor();
    for (const r of named) {
      const row = await owner.ownerMedia.getById(r.slug, r.mediaId as string).catch(() => null);
      if (row && row.slug === r.slug) out.set(r.mediaId as string, { kind: "owner" });
    }
  } catch {
    // No owner tables in this process.
  }
  if (selectDataBackend() !== "postgres") return out;
  for (const slug of new Set(named.map((r) => r.slug))) {
    const stock = await storeDb()
      .stockMedia.listBySlug(slug)
      .catch(() => []);
    for (const m of stock) if (!out.has(m.id) && named.some((r) => r.mediaId === m.id)) out.set(m.id, { kind: "stock", stockPhotoId: m.stockPhotoId });
  }
  return out;
}
