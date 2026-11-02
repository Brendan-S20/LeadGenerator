import type { OwnerPhotoSource } from "@/lib/pipeline/run";
import { selectDataBackend } from "@/app/_lib/data-backend";
import {
  buildOwnerMap,
  liveOwnerRows,
  ownerLedgerUnfinished,
  photoEmailPreflight,
  promoteOwnerPhotos,
  type PhotoEmailMiss,
  type PromoteDeps,
  type PromoteOutcome,
} from "@/app/_lib/photos/promote";
import { promoteDepsFor } from "@/app/_lib/photos/wiring";
import { tenantClaimed } from "./claimed";
import type { ServedSite, StoreRoots } from "./store";

/**
 * A first generation places approved owner photos: docs/03 INV-14, "Ruling
 * 2026-09-28, a first generation places approved owner photos" (GP1 to GP7),
 * and ADR-0019's 2026-09-28 addendum. Two halves, both called by
 * generate-on-request (`./generate.ts`) and by nothing else:
 *
 *   OFFER (before the build). A source is offered only when the tenant is
 *   claimed (`tenantClaimed`, the regenerate's own check) and the promote's
 *   step 1b email preflight passes (`photoEmailPreflight`, the one copy). The
 *   map comes from the promote's step 2 builder over live rows
 *   (`liveOwnerRows`, then `buildOwnerMap` once PLAN names the pack), never
 *   a stored map. Any miss, and any throw on the way, generates without
 *   photos and is not an error (GP2, GP3).
 *
 *   FINISH (after the write and the re-read). Whenever the served version's
 *   `ownerChange` is unfinished (`ownerLedgerUnfinished`), whoever wrote it,
 *   the promote runs, awaited inside the generation's own promise: its step 1
 *   writes one site_photos action_log row per grant at the version's
 *   `generation.finishedAt`, and its step 7 sends the photos-up email. A
 *   photo withdrawn or a grant revoked since the offer comes down in that
 *   same promote, and the one email counts by id at send time (GP6). This
 *   half never throws: a promote throw or refusal is returned and logged
 *   naming the slug, and never reaches the generation's `writeFailure`,
 *   because a served site must not be recorded as a failed generation (GP4).
 *   CF2 lists the version until it is finished, the B3 cron reports it 36
 *   hours after its finish (GP5), and `photo-link --approve` on the placed
 *   ids finishes it.
 *
 * The regenerate's served branch never reaches this module (GP1): a served
 * site takes photos only by the promote, and the regenerate carries served
 * photos forward itself.
 */

export interface FirstGenerationPhotoDeps {
  /** GP2: the regenerate's claimed check. */
  readonly claimed: (slug: string) => Promise<boolean>;
  /** The promote's dependencies for this process. Throwing (no bytes store wired) means no photos. */
  readonly promote: () => PromoteDeps;
  /** One line per outcome worth recording, naming the slug. Defaults to the console. */
  readonly log?: (line: string) => void;
}

/** Why no source was offered. Every one generates without photos. */
export type NoPhotosReason = "not_claimed" | PhotoEmailMiss | "no_approved_photos" | "unavailable";

export type FirstGenerationOffer =
  | { readonly kind: "offered"; readonly source: OwnerPhotoSource; readonly ids: readonly string[] }
  | { readonly kind: "none"; readonly reason: NoPhotosReason; readonly error?: string };

export type FirstGenerationFinish =
  /** The served version has no owner change, or its ledger is already finished. */
  | { readonly kind: "not_needed" }
  | { readonly kind: "promote"; readonly outcome: PromoteOutcome }
  /** The promote threw; the version stays unfinished for CF2, GP5 and `--approve`. */
  | { readonly kind: "promote_threw"; readonly error: string }
  /** The promote's dependencies could not be resolved; unfinished as above. */
  | { readonly kind: "unavailable"; readonly error: string };

const LABEL = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/;

/** An error's class name, never its message (ADR-0024 decision 2). */
function errorClass(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  return LABEL.test(err.name) ? err.name : "Error";
}

const logOf = (deps: FirstGenerationPhotoDeps) => deps.log ?? ((line: string) => console.info(line));

/**
 * The offer. Read only, never throws. A tenant that is not claimed is not
 * logged (the usual preview); every other miss is, naming the slug.
 */
export async function offerFirstGenerationPhotos(slug: string, deps: FirstGenerationPhotoDeps): Promise<FirstGenerationOffer> {
  const log = logOf(deps);
  let offer: FirstGenerationOffer;
  try {
    offer = await buildOffer(slug, deps);
  } catch (err) {
    offer = { kind: "none", reason: "unavailable", error: errorClass(err) };
  }
  if (offer.kind === "offered") log(`[generate] ${slug}: owner photos offered (${offer.ids.length} approved)`);
  else if (offer.reason !== "not_claimed" && offer.reason !== "no_approved_photos") {
    log(`[generate] ${slug}: generating without owner photos (${offer.reason}${offer.error ? `, ${offer.error}` : ""})`);
  }
  return offer;
}

async function buildOffer(slug: string, deps: FirstGenerationPhotoDeps): Promise<FirstGenerationOffer> {
  if (!(await deps.claimed(slug))) return { kind: "none", reason: "not_claimed" };
  let promote: PromoteDeps;
  try {
    promote = deps.promote();
  } catch (err) {
    return { kind: "none", reason: "unavailable", error: errorClass(err) };
  }
  const email = await photoEmailPreflight(slug, promote);
  if (!email.ok) return { kind: "none", reason: email.reason };
  const live = await liveOwnerRows(slug, promote, { pack: null });
  // Nothing is served, so no photo is served and the read cannot stop; a
  // photo whose variant cannot be read now simply waits for a later promote.
  if (live.kind !== "rows" || live.usable.length === 0) return { kind: "none", reason: "no_approved_photos" };
  const usable = [...live.usable];
  const slotOf = new Map(usable.map((r) => [r.id, r.slot]));
  return {
    kind: "offered",
    source: { mapFor: (pack) => buildOwnerMap(pack, usable), slotIdOf: (id) => slotOf.get(id) },
    ids: usable.map((r) => r.id).sort(),
  };
}

/**
 * The finish, given the served version as re-read after the write. Never
 * throws. Runs the promote only when that version's owner change is
 * unfinished; a ledger that cannot be read counts as unfinished, and the
 * promote then refuses `owner_ledger_pending` itself if it still cannot.
 */
export async function finishFirstGenerationPhotos(
  slug: string,
  served: Pick<ServedSite, "ref" | "inputs"> | null,
  deps: FirstGenerationPhotoDeps,
): Promise<FirstGenerationFinish> {
  const change = served?.inputs?.ownerChange;
  if (!served || !change || (change.added.length === 0 && change.removed.length === 0)) return { kind: "not_needed" };
  const log = logOf(deps);
  let promote: PromoteDeps;
  try {
    promote = deps.promote();
  } catch (err) {
    const error = errorClass(err);
    log(`[generate] ${slug}: owner photo promote could not run after the write (${error}); the version stays unfinished for CF2 and the B3 alert`);
    return { kind: "unavailable", error };
  }
  let unfinished = true;
  try {
    unfinished = ownerLedgerUnfinished(served.ref, change, await promote.review.siteActions.listBySlug(slug));
  } catch {
    unfinished = true;
  }
  if (!unfinished) return { kind: "not_needed" };
  try {
    const outcome = await promoteOwnerPhotos(slug, promote);
    const detail = outcome.kind === "refused" ? ` ${outcome.reason}` : "";
    const notified = "notify" in outcome && outcome.notify ? `, owner ${outcome.notify.notified ? "notified" : "not notified"}` : "";
    log(`[generate] ${slug}: owner photo promote after the write: ${outcome.kind}${detail}${notified}`);
    return { kind: "promote", outcome };
  } catch (err) {
    const error = errorClass(err);
    log(`[generate] ${slug}: owner photo promote after the write threw (${error}); the version stays unfinished for CF2 and the B3 alert`);
    return { kind: "promote_threw", error };
  }
}

/** This process's wiring: the store's claimed check and the promote's own dependencies over `roots`. */
export function defaultFirstGenerationPhotoDeps(roots: StoreRoots): FirstGenerationPhotoDeps {
  return {
    claimed: tenantClaimed,
    promote: () => promoteDepsFor(selectDataBackend(), process.env, roots),
  };
}
