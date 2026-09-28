import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { ownerLedgerMissing, ownerLedgerUnfinished } from "@/app/_lib/photos/promote";
import { reviewTablesFor } from "@/app/_lib/photos/wiring";
import { listProspectSlugs, readServedSite, type ServedSite } from "@/app/_lib/sites/store";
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

// ------------------------------------------------- GP5: unfinished changes

/**
 * GP5 (docs/03 INV-14, "Ruling 2026-09-28, a first generation places approved
 * owner photos"): a served version whose owner-photo change has ids on no
 * action_log row naming it (`ownerLedgerUnfinished`) 36 hours after its
 * `generation.finishedAt`. INV-2's 48 hours run from that change, and the
 * row check above cannot see a row that does not exist, so the scheduled
 * check reads these too. A first generation started by a preview visit has
 * nobody watching its promote, which is why the dashboard's CF2 group is not
 * enough on its own.
 *
 * Per slug in both backends, over the fenced slug list, the served read and
 * the tenant's own action_log read; a slug whose read fails fails the check,
 * so an unfinished version there is never silently missing. Read only.
 */
export interface UnfinishedOwnerChange {
  readonly slug: string;
  /** The served version's ref. */
  readonly ref: string;
  /** The version's `generation.finishedAt`, from which INV-2's hours run. */
  readonly finishedAt: string;
  /** How many of the change's ids no row names. */
  readonly unlogged: number;
}

export type UnfinishedOwnerChangeCheck =
  | { readonly ok: true; readonly versions: readonly UnfinishedOwnerChange[] }
  | { readonly ok: false; readonly error: string };

/** The read, given the cutoff (an ISO instant): versions finished strictly before it, unfinished now. */
export type UnfinishedOwnerChangeReader = (finishedBefore: string) => Promise<readonly UnfinishedOwnerChange[]>;

export function perSlugUnfinishedOwnerChangeReader(
  slugs: () => Promise<readonly string[]>,
  served: (slug: string) => Promise<Pick<ServedSite, "ref" | "generation" | "inputs"> | null>,
  actionsFor: (slug: string) => Promise<readonly SitePhotoActionRow[]>,
): UnfinishedOwnerChangeReader {
  return async (finishedBefore) => {
    const cutoff = Date.parse(finishedBefore);
    const out: UnfinishedOwnerChange[] = [];
    for (const slug of await slugs()) {
      const site = await served(slug);
      const change = site?.inputs?.ownerChange;
      if (!site || !change || (change.added.length === 0 && change.removed.length === 0)) continue;
      // An unreadable finish time is listed, never hidden.
      if (Date.parse(site.generation.finishedAt) >= cutoff) continue;
      const actions = await actionsFor(slug);
      if (!ownerLedgerUnfinished(site.ref, change, actions)) continue;
      const missing = ownerLedgerMissing(site.ref, change, actions);
      out.push({ slug, ref: site.ref, finishedAt: site.generation.finishedAt, unlogged: missing.added.length + missing.removed.length });
    }
    return out;
  };
}

export function defaultUnfinishedOwnerChangeReader(backend: DataBackend = selectDataBackend()): UnfinishedOwnerChangeReader {
  return perSlugUnfinishedOwnerChangeReader(
    () => listProspectSlugs(),
    (slug) => readServedSite(slug),
    (slug) => reviewTablesFor(backend).siteActions.listBySlug(slug),
  );
}

/**
 * GP5b: oldest first by the INSTANT, never by the stored string (a readable
 * time not in canonical form sorts wrong as text). A finish time that cannot
 * be read has no age, so it sorts first, where the alert's capped list always
 * shows it; the alert maps it to null. Ties by slug.
 */
function byFinish(x: UnfinishedOwnerChange, y: UnfinishedOwnerChange): number {
  const a = Date.parse(x.finishedAt);
  const b = Date.parse(y.finishedAt);
  const aUnreadable = Number.isNaN(a);
  const bUnreadable = Number.isNaN(b);
  if (aUnreadable !== bUnreadable) return aUnreadable ? -1 : 1;
  if (!aUnreadable && a !== b) return a - b;
  return x.slug.localeCompare(y.slug);
}

/** Every served version with an owner change unfinished 36 hours after its finish at `now`, oldest first, or the failure by class. Never throws. */
export async function loadUnfinishedOwnerChangesForOps(now: Date, read?: UnfinishedOwnerChangeReader): Promise<UnfinishedOwnerChangeCheck> {
  try {
    const versions = await (read ?? defaultUnfinishedOwnerChangeReader())(unnotifiedCutoff(now));
    return { ok: true, versions: [...versions].sort(byFinish) };
  } catch (err) {
    return { ok: false, error: thrownKind(err) };
  }
}
