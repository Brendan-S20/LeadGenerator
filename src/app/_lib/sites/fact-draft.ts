import { idsOf, type PromoteDeps } from "@/app/_lib/photos/promote";
import { paidFactsRefusal, type PaidFactsRefusal } from "./facts-confirmed";
import { factsDigest, ownerMapOf } from "./inputs";
import { preflightNotice, sendNotice, type NoticeDeps, type NoticeOutcome } from "./regenerate";
import type { FactDraft, PromoteInput, PromoteResult, ProspectRecord, RegenerateDiscardView, ServedSite } from "./store";

export { FACT_EDIT_DRAFTS_ENABLED } from "./fact-draft-flag";

/**
 * Paid-tenant fact edits, rebuild-first unpublished (docs/03 INV-9, ruled
 * 2026-10-29, Option 1; ADR-0041). The order:
 *
 *   1. An operator edits a paid tenant's facts (`/ops/facts/act`). The facts
 *      digest changes; no confirmation is written; the live site keeps
 *      serving the last confirmed build.
 *   2. The regenerate, where KK6-F5 would refuse the unconfirmed facts,
 *      writes an UNPUBLISHED draft beside the served site instead
 *      (`./regenerate.ts`, the draft branch). It is a marked row (postgres)
 *      or `draft/` (files) and no host serves it.
 *   3. `/account` shows the facts for confirmation against the draft's facts
 *      version (`draftIsCurrent`), not the served one, so `site_out_of_date`
 *      does not block this path.
 *   4. The owner confirms; `promoteFactDraft` swaps the draft in through the
 *      one sanctioned replacement of a served site (`promote`, compare and
 *      set on the served ref). KK6-F5 is checked again first, so a promote
 *      without a confirmation of exactly these facts is refused.
 *
 * A draft that fails its gate is a discard: the live site stays and nothing
 * asks the owner to confirm (no current draft, so the step stays unavailable).
 * Promoting changes the served version only. It never changes the tenant's
 * publish status, so a canceled tenant taken offline stays offline.
 */

/**
 * A draft is current when it was built beside what is served now and from
 * the facts on record now. Anything else is stale and is never confirmed
 * against or promoted.
 */
export function draftIsCurrent(
  draft: Pick<FactDraft, "basedOn" | "inputs"> | null,
  served: Pick<ServedSite, "ref"> | null,
  factsVersion: string,
): draft is FactDraft {
  return draft !== null && served !== null && draft.basedOn === served.ref && draft.inputs !== null && draft.inputs.factsSha256 === factsVersion;
}

/**
 * Where a paid tenant's facts edit stands, for the ops page:
 *   not_needed  the served site was built from the facts on record.
 *   needed      the facts changed and no draft of them exists yet: build one.
 *   ready       a current draft waits for the owner's confirmation.
 *   failed      the latest draft attempt since the last edit was discarded;
 *               the live site stays and the owner is not asked.
 */
export type FactDraftStatus = "not_needed" | "needed" | "ready" | "failed";

export function factDraftStatus(input: {
  readonly factsVersion: string;
  readonly served: Pick<ServedSite, "ref" | "inputs"> | null;
  readonly draft: Pick<FactDraft, "basedOn" | "inputs"> | null;
  readonly discard: Pick<RegenerateDiscardView, "at"> | null;
  /** When the newest applied fact edit was made, or null. */
  readonly lastEditAt: string | null;
}): FactDraftStatus {
  const { factsVersion, served, draft, discard, lastEditAt } = input;
  if (!served || served.inputs?.factsSha256 === factsVersion) return "not_needed";
  if (draftIsCurrent(draft, served, factsVersion)) return "ready";
  if (discard && discard.at && (lastEditAt === null || discard.at > lastEditAt)) return "failed";
  return "needed";
}

export type DraftPromoteRefusal =
  /** No draft, or one built beside another served version or from other facts. */
  | "draft_stale"
  /** KK6-F5: the owner has not confirmed the facts the draft was built from. */
  | PaidFactsRefusal
  /** An owner photo the draft carries is no longer approved under an unrevoked grant, or cannot be read. */
  | "owner_photos_changed"
  /** Issue #520: the site is live and the draft does not pass the publish gate, so the live version stays. */
  | "publish_blocked"
  /** Issue #520: whether the site is live, or the publish gate, could not be read. */
  | "publish_unavailable"
  | "not_found";

export type DraftPromoteOutcome =
  | {
      readonly kind: "promoted";
      readonly ref: string;
      readonly createdAt: string;
      readonly notice: NoticeOutcome;
      /** Issue #520: on a live site, whether the promoted version's publish row was written. */
      readonly republished?: boolean;
    }
  | { readonly kind: "refused"; readonly reason: DraftPromoteRefusal }
  /** Something else was swapped in between the read and the swap; the draft is stale now. */
  | { readonly kind: "stale" };

export interface DraftPromoteDeps extends NoticeDeps {
  readonly prospect: (slug: string) => Promise<ProspectRecord | null>;
  readonly readServed: (slug: string) => Promise<ServedSite | null>;
  readonly readDraft: (slug: string) => Promise<FactDraft | null>;
  readonly promote: (slug: string, args: PromoteInput) => Promise<PromoteResult>;
  /** True when the subscription state is not `none`: only then is there an owner to tell. */
  readonly claimed: (slug: string) => Promise<boolean>;
  /** KK6-F5. Defaults to `paidFactsRefusal`. */
  readonly factsConfirmation?: (slug: string, facts: ProspectRecord["facts"]) => Promise<PaidFactsRefusal | null>;
  /** The photo promote's reads, needed only when the draft carries owner photos. */
  readonly ownerPhotos?: () => PromoteDeps;
  /**
   * Issue #520: a live site serves only the version its last publish names,
   * so the confirmed draft is gated and published with the swap (the owner's
   * button is "Confirm and Publish", ADR-0041). Absent: no publish step.
   */
  readonly livePublish?: LivePublishDeps;
  readonly now?: () => Date;
}

export interface LivePublishDeps {
  /** The version the last publish put live, or null when the site is not live. */
  readonly liveRef: (slug: string) => Promise<string | null>;
  /** The publish gate on the draft as it would publish, with the confirmed record. */
  readonly passes: (slug: string, draft: FactDraft, record: ProspectRecord) => Promise<boolean>;
  /** Writes the publish row naming `ref` and clears the tenant's cached pages. Throws when the row is not written. */
  readonly publish: (slug: string, ref: string) => Promise<void>;
}

/**
 * The owner confirmed: swap the current draft in. Reads only until the swap;
 * after it nothing throws, and the G1 notice reports its own outcome.
 */
export async function promoteFactDraft(slug: string, deps: DraftPromoteDeps): Promise<DraftPromoteOutcome> {
  const refused = (reason: DraftPromoteRefusal): DraftPromoteOutcome => ({ kind: "refused", reason });
  const now = deps.now ?? (() => new Date());
  const record = await deps.prospect(slug);
  if (!record) return refused("not_found");
  const factsVersion = factsDigest(record.facts);
  const served = await deps.readServed(slug);
  const draft = await deps.readDraft(slug);
  if (!draftIsCurrent(draft, served, factsVersion) || !served || !draft.inputs) return refused("draft_stale");

  // KK6-F5 holds for the promote: only facts the owner confirmed reach the live host.
  const unconfirmed = await (deps.factsConfirmation ?? paidFactsRefusal)(slug, record.facts);
  if (unconfirmed) return refused(unconfirmed);

  // The owner photos the draft carries must still be up by the owner's consent.
  const carried = [...idsOf(ownerMapOf(draft.inputs))].sort();
  if (carried.length > 0) {
    let owner: PromoteDeps;
    try {
      if (!deps.ownerPhotos) return refused("owner_photos_changed");
      owner = deps.ownerPhotos();
      for (const id of carried) {
        const row = await owner.tables.ownerMedia.getById(slug, id);
        const grant = row ? await owner.tables.sitePhotoGrants.getById(slug, row.consentGrantId) : null;
        if (!row || row.reviewStatus !== "approved" || !grant || grant.revokedAt !== null) return refused("owner_photos_changed");
      }
    } catch {
      return refused("owner_photos_changed");
    }
  }

  // Issue #520: on a live site, the draft must pass the publish gate before
  // the swap; a draft that does not leaves the live version serving.
  let live = false;
  if (deps.livePublish) {
    try {
      live = (await deps.livePublish.liveRef(slug)) !== null;
      if (live && !(await deps.livePublish.passes(slug, draft, record))) return refused("publish_blocked");
    } catch {
      return refused("publish_unavailable");
    }
  }

  const claimed = await deps.claimed(slug);
  const pre = claimed ? await preflightNotice(slug, deps) : null;

  const result = await deps.promote(slug, {
    replaces: served.ref,
    site: { pages: draft.pages, inputs: draft.inputs, generation: draft.generation },
  });
  if (result.outcome === "stale") return { kind: "stale" };
  let republished: boolean | undefined;
  if (live && deps.livePublish) {
    try {
      await deps.livePublish.publish(slug, result.ref);
      republished = true;
    } catch {
      republished = false;
    }
  }

  const notice: NoticeOutcome =
    pre === null
      ? { status: "not_claimed" }
      : pre.ok
        ? await sendNotice(record, result.createdAt, pre.notice, now)
        : { status: "failed", error: pre.reason };
  return { kind: "promoted", ref: result.ref, createdAt: result.createdAt, notice, ...(republished === undefined ? {} : { republished }) };
}
