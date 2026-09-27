import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { reviewTablesFor } from "@/app/_lib/photos/wiring";
import { listProspectSlugs } from "@/app/_lib/sites/store";
import type { SitePhotoActionOpsRow, SitePhotoActionRow } from "@/lib/providers/db/types";
import { thrownKind } from "./write-audit";

/**
 * The 36-hour unnotified check (INV-14 B3, INV-2; INV-8 amendment 2026-09-27c,
 * O1 to O6): every `action_log` row whose owner notice has not been stamped
 * and that was performed more than 36 hours ago. One loader, read by both
 * the scheduled alert (`/api/cron/unnotified`) and the dashboard's
 * needs-attention, so the two cannot disagree about which rows are late.
 *
 * Postgres: the one fenced cross-tenant read,
 * `db.sitePhotoActions.listForOps({ unnotified: true, performedBefore })`,
 * which returns exactly the O2 fields (O6). Files: the same filter composed
 * from the per-tenant read over the prospect list, as the dashboard always
 * has. Read only: nothing here writes, and nothing here ever sets
 * `notified_at` (O4: an alert is not the owner's notice).
 *
 * The loader never throws. A failed read is `{ ok: false, error }`, the error
 * by class only (ADR-0024 decision 2), so the caller can log it and show it
 * (O5) instead of reading it as "nothing late".
 */

/** INV-2: an operator must be reached about an unnotified action_log row within this window. */
export const UNNOTIFIED_ALERT_HOURS = 36;

const HOUR_MS = 60 * 60 * 1000;

/** One late row, by identifiers only (O2). */
export interface UnnotifiedRow {
  readonly id: string;
  readonly slug: string;
  readonly actionClass: string;
  readonly performedAt: string;
}

export type UnnotifiedCheck = { readonly ok: true; readonly rows: readonly UnnotifiedRow[] } | { readonly ok: false; readonly error: string };

/** The read, given the cutoff (an ISO instant): rows performed strictly before it with no notice. */
export type UnnotifiedReader = (performedBefore: string) => Promise<readonly UnnotifiedRow[]>;

/** The ISO instant 36 hours before `now`. */
export function unnotifiedCutoff(now: Date): string {
  return new Date(now.getTime() - UNNOTIFIED_ALERT_HOURS * HOUR_MS).toISOString();
}

const fromOpsRow = (r: SitePhotoActionOpsRow): UnnotifiedRow => ({ id: r.id, slug: r.slug, actionClass: r.class, performedAt: r.performedAt });

/** Postgres: the fenced cross-tenant read. */
export function postgresUnnotifiedReader(): UnnotifiedReader {
  return async (performedBefore) => (await storeDb().sitePhotoActions.listForOps({ unnotified: true, performedBefore })).map(fromOpsRow);
}

/**
 * Files, or any per-tenant read: the same filter over each slug's rows. A
 * per-slug read that fails fails the whole check, so a late row on that slug
 * is never silently missing.
 */
export function perSlugUnnotifiedReader(
  slugs: () => Promise<readonly string[]>,
  actionsFor: (slug: string) => Promise<readonly SitePhotoActionRow[]>,
): UnnotifiedReader {
  return async (performedBefore) => {
    const cutoff = Date.parse(performedBefore);
    const out: UnnotifiedRow[] = [];
    for (const slug of await slugs()) {
      for (const a of await actionsFor(slug)) {
        if (a.notifiedAt !== null) continue;
        if (!(Date.parse(a.performedAt) < cutoff)) continue;
        out.push({ id: a.id, slug: a.slug, actionClass: a.class, performedAt: a.performedAt });
      }
    }
    return out.sort((x, y) => x.performedAt.localeCompare(y.performedAt) || x.id.localeCompare(y.id));
  };
}

export function defaultUnnotifiedReader(backend: DataBackend = selectDataBackend()): UnnotifiedReader {
  if (backend === "postgres") return postgresUnnotifiedReader();
  return perSlugUnnotifiedReader(
    () => listProspectSlugs(),
    (slug) => reviewTablesFor("files").siteActions.listBySlug(slug),
  );
}

/** Every row unnotified past 36 hours at `now`, oldest first, or the failure by class. Never throws. */
export async function loadUnnotifiedForOps(now: Date, read?: UnnotifiedReader): Promise<UnnotifiedCheck> {
  try {
    const rows = await (read ?? defaultUnnotifiedReader())(unnotifiedCutoff(now));
    return { ok: true, rows: [...rows].sort((x, y) => x.performedAt.localeCompare(y.performedAt) || x.id.localeCompare(y.id)) };
  } catch (err) {
    return { ok: false, error: thrownKind(err) };
  }
}
