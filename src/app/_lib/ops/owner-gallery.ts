import { defaultGalleryServeDeps, galleryPairsFor, type GalleryServeDeps } from "@/app/_lib/owner-gallery/serve";
import { ownerGalleryAvailable, packTakesPairs, usableHalf } from "@/app/_lib/owner-gallery/store";
import { checkGalleryCaption } from "@/lib/pipeline/gallery-caption";
import type { OwnerGalleryPairRow } from "@/lib/providers/db/types";

/**
 * Issue #66: the operator's view of owner before and after pairs. Every
 * stored pair, by tenant and then the owner's order, with whether a visitor
 * sees it right now. "Showing" is read from the serve path itself
 * (`galleryPairsFor`), so it means the pair draws into the gallery band of a
 * page that has one. Read only: the operator takes a photo down through
 * /ops/uploads (withdraw), which takes its pair off on the next request.
 *
 * A pair that does not draw carries the first reason in the order the serve
 * path checks: the plan, the pack, the caption against the confirmed record,
 * then the photos.
 */

export type OpsGalleryStatus = "showing" | "plan" | "pack" | "caption" | "photo_off" | "unread";

export interface OpsGalleryRow {
  readonly pair: OwnerGalleryPairRow;
  readonly status: OpsGalleryStatus;
}

export const OPS_GALLERY_STATUS_TEXT: Readonly<Record<OpsGalleryStatus, string>> = {
  showing: "showing",
  plan: "not shown: the plan has no gallery",
  pack: "not shown: no confirmed record or the pack takes no pairs",
  caption: "not shown: the caption fails the claims check",
  photo_off: "not shown: a photo is withdrawn, rejected or its grant revoked",
  unread: "not read",
};

async function whyNot(pair: OwnerGalleryPairRow, now: Date, deps: GalleryServeDeps): Promise<OpsGalleryStatus> {
  if (!ownerGalleryAvailable(await deps.subscription(pair.slug))) return "plan";
  const record = await deps.record(pair.slug);
  if (!record?.packId || !packTakesPairs(record.packId)) return "pack";
  if (!checkGalleryCaption(pair.caption, record.facts, record.packId, now).ok) return "caption";
  const tables = deps.tables();
  const before = await usableHalf(pair.slug, pair.beforeMediaId, "job_before", record.packId, tables);
  const after = await usableHalf(pair.slug, pair.afterMediaId, "job_after", record.packId, tables);
  return before && after ? "unread" : "photo_off";
}

export async function listOpsGalleryPairs(now: Date = new Date(), deps: GalleryServeDeps = defaultGalleryServeDeps): Promise<OpsGalleryRow[]> {
  const pairs = await deps.store().listForOps();
  const bySlug = new Map<string, OwnerGalleryPairRow[]>();
  for (const pair of pairs) bySlug.set(pair.slug, [...(bySlug.get(pair.slug) ?? []), pair]);
  const out: OpsGalleryRow[] = [];
  for (const [slug, rows] of bySlug) {
    const drawn = await galleryPairsFor(slug, now, deps);
    const shown = new Set(drawn.map((p) => `${p.before.mediaId}:${p.after.mediaId}`));
    for (const pair of rows) {
      if (shown.has(`${pair.beforeMediaId}:${pair.afterMediaId}`)) {
        out.push({ pair, status: "showing" });
        continue;
      }
      const status = await whyNot(pair, now, deps).catch((): OpsGalleryStatus => "unread");
      out.push({ pair, status });
    }
  }
  return out;
}
