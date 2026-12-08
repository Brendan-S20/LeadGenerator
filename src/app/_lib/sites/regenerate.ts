import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { isGenerationPinError } from "@/lib/pipeline/run";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import type { RenderedGateContext } from "@/lib/pipeline/qa-rendered";
import type { EmailMessage } from "@/lib/providers/email/templates";
import type { RegenerateDiscardReason } from "@/lib/providers/db/types";
import type { OwnerPhotoMap } from "@/lib/photos/owner";
import { isSiteLinkOnly } from "@/app/_lib/photos/copy";
import {
  buildOwnerMap,
  finishOwnerChange,
  gateOwnerPhotos,
  idsOf,
  mediaIdsIn,
  ownerLedgerUnfinished,
  ownerVariantReadable,
  pairPartnerAsked,
  pairPartnersOf,
  placedOwnerMap,
  removalAsked,
  removalCause,
  servedFloorProblem,
  type OwnerChangeFinish,
  type PromoteDeps,
  type RemovalCause,
} from "@/app/_lib/photos/promote";
import type { OwnerMediaRow } from "@/app/_lib/photos/tables";
import { buildCandidate, type Candidate, type CandidateRequest } from "./candidate";
import { paidFactsRefusal, type PaidFactsRefusal } from "./facts-confirmed";
import { planTierFor } from "./plan-tier";
import { FACT_EDIT_DRAFTS_ENABLED } from "./fact-draft-flag";
import { ownerMapOf, type StoredSiteInputs } from "./inputs";
import { composeSiteRebuiltEmail, G1_NOTICE_APPROVED } from "./rebuilt-notice";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { FIXTURE_REPLAY_CHANNEL, LIVE_CHANNEL_ENV } from "./provider-bootstrap";
import { renderFromInputs } from "./render";
import { gateServedBytes } from "./served-gate";
import type { FactDraft, FactDraftInput, PromoteInput, PromoteResult, ProspectRecord, RegenerateDiscardRecord, ServedSite } from "./store";

/**
 * The operator regenerate. ADR-0023: a candidate is built beside the served
 * site and swapped in only on a clean gate, so a regenerate can never take a
 * live site down.
 *
 *   Nothing served (decision 1). A first generation: the caller's
 *   `firstGeneration` clears any `qa_failed` record and runs generate-on-
 *   request unchanged. Nothing can go down, and G1 does not reach it. That
 *   generation may place a claimed tenant's approved owner photos and runs
 *   the promote after its write (`./generate.ts`, docs/03 INV-14, "Ruling
 *   2026-09-28, a first generation places approved owner photos", GP1).
 *
 *   The served branch below NEVER offers the build an owner photo source,
 *   pinned or not (GP1): `buildCandidate` refuses a pin plus a source, but an
 *   unclaimed tenant's regenerate is unpinned, so the guard is this branch.
 *   A served site takes new photos only by the photo promote; served photos
 *   are carried forward by step 3.
 *
 *   Something served (decisions 2 to 7), in this order:
 *     1. Preflight, before any model call, nothing written. KK6-F5 first:
 *        a PAID tenant (subscription active, past_due or canceled) whose
 *        owner has not confirmed the facts on record now is refused
 *        (`facts_unconfirmed`, or `facts_confirm_unavailable` when that
 *        cannot be read), `./facts-confirmed.ts`; nothing while
 *        `FACT_CONFIRM_STEP_ENABLED` is false. Then, for a CLAIMED
 *        tenant (subscription state not `none`), the G1 notice must be
 *        sendable: a transactional sender (`no_email_sender`), a watched
 *        reply-to (`no_reply_to`), the account address (`no_recipient`), a
 *        site link that is only a site link (`no_site_link`) and compliance's
 *        approval of the wording (`notice_unapproved`); and the served
 *        version must carry stored inputs to pin its look (`no_inputs`,
 *        INV-20). For every tenant whose served version shows owner photos
 *        (decision 7, the carry-forward), each is read LIVE, never trusted
 *        from the stored map: a photo still approved under an unrevoked grant
 *        is carried, and its 640 WebP variant must read back
 *        (`variants_unreadable`, ruling B1, as the promote refuses); a photo
 *        withdrawn or whose grant was revoked is a takedown the owner asked
 *        for, and so is the other half of the served pair whose half was
 *        (docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair
 *        withdrawn": not carried, its variant not read, kept approved), and
 *        then the photo email must be sendable (the promote's
 *        `no_email_sender`, `no_reply_to`, `no_recipient`, `no_site_link`);
 *        any other state would take a photo down unasked
 *        (`unrequested_removal`). The promote that put the served photos up
 *        must have finished its ledger (`owner_ledger_pending`, INV-1).
 *     2. The candidate (`./candidate.ts`), store-free. A claimed tenant's is
 *        pinned to the served theme and presentation; a pin the pipeline
 *        refuses is refused here (`pin_refused`) before its first model call.
 *     3. The carry-forward: the promote's model-free re-dress
 *        (`src/app/_lib/photos/promote.ts` steps 2 and 3, `buildOwnerMap`
 *        over the live rows, then `placedOwnerMap`) places the carried
 *        photos in the candidate's plan and the pages are rendered with them.
 *        Only served photos are carried: one approved but never served waits
 *        for the photo promote, which puts it up and tells the owner.
 *     4. RULING B1, over the exact bytes a swap would serve: every served
 *        photo is drawn by the candidate's pages unless the owner asked for
 *        it to come down. A carried photo the new plan cannot place (its
 *        position is gone) discards the candidate with its spend
 *        (`owner_photo_unplaceable`), and the served site keeps it.
 *     5. The full gate over those bytes: the shared served-bytes gate
 *        (`./served-gate.ts`), handed the carried map when photos are
 *        carried (`gateOwnerPhotos`); with none carried its map is empty, so
 *        any owner photo the candidate draws fails the owner image rule.
 *     6. Byte-equal to what is served: nothing to swap and nothing to tell.
 *        On the fixture replay channel this is REFUSED, not a quiet discard
 *        (#114): replay serves the recorded fixture's copy for every tenant,
 *        so no regenerate on it can change copy or brand, and the operator is
 *        told the live model channel is what would. The candidate is still
 *        recorded as an `unchanged` discard with its spend.
 *     7. The swap, compare and set on the served ref (`promote_site`, or the
 *        files lock plus ref digest). `stale` means a photo promote or another
 *        regenerate swapped first; the candidate is discarded and NEVER
 *        retried against the new served version, which may carry a change it
 *        lacks.
 *     8. A requested takedown the swap carried out is finished as the promote
 *        finishes one (`finishOwnerChange`): one site_photos action_log row
 *        per grant, naming the new version, and the removal email. That row
 *        records the owner's own request landing, on the grant it concerns;
 *        the regenerate itself still acts under no consent grant. The new
 *        version's `ownerChange` names the removal, so a row write that fails
 *        is finished by a promote re-run.
 *     9. The G1 notice, only on `promoted` and only for a claimed tenant. A
 *        send that fails (or a fact the composer refuses) leaves the swap in
 *        place and comes back as the notice outcome, for the ops_audit row.
 *   THE DRAFT BRANCH (INV-9, ruled 2026-10-29, Option 1; ADR-0041). When
 *   KK6-F5 answers `facts_unconfirmed` (a paid tenant, facts edited since
 *   the owner last confirmed) and `FACT_EDIT_DRAFTS_ENABLED` is on, the
 *   regenerate does not refuse: it builds the candidate exactly as above
 *   (steps 1 to 5, the notice preflight included, so the promote can tell
 *   the owner) and writes it as an UNPUBLISHED draft (`writeDraft`) in place
 *   of steps 6 to 9. Nothing served changes, nothing is swapped, no notice is
 *   sent. The draft reaches the live host only through `./fact-draft.ts`'s
 *   promote, after the owner confirms its facts, where KK6-F5 is checked
 *   again. A served owner photo asked down refuses the draft
 *   (`owner_photo_change_pending`): the photo change runs first, so a draft
 *   never carries a takedown. `facts_confirm_unavailable` still refuses.
 *   A draft that fails its gate or ruling B1 is a discard like any other,
 *   and the live site stays as it was.
 *
 *   A candidate that fails its gate or ruling B1, goes stale or is
 *   byte-equal is a DISCARD (decision 4): recorded with its spend through
 *   `recordDiscard`, never as `qa_failed`, so the served site keeps serving.
 *
 * ONE PER SLUG PER PROCESS. A second regenerate of a slug while one runs
 * answers `in_progress` and spends nothing. Two processes can both spend; the
 * compare and set swaps one (ADR-0023, consequences).
 *
 * A throw from the pipeline or a store before anything was recorded
 * propagates: nothing was written and the served site is untouched. After the
 * swap nothing throws: the notice step reports its own failure.
 */

export type RegenerateRefusal =
  | "not_found"
  | "no_email_sender"
  | "no_reply_to"
  | "no_recipient"
  | "no_site_link"
  | "notice_unapproved"
  | "no_inputs"
  /** A served owner photo's variant cannot be read now (ruling B1, as the promote refuses). */
  | "variants_unreadable"
  /** A served owner photo is in a state that is neither carried nor asked down (ruling B1, as the promote refuses). */
  | "unrequested_removal"
  /** The promote that put the served photos up has not written its action_log rows yet (INV-1). */
  | "owner_ledger_pending"
  /** The served before and after pair is under the pair floor now, so no plan could draw it (ruling B1, named). */
  | "owner_photo_below_floor"
  | "pin_refused"
  /** KK6-F5: a paid tenant, and the owner has not confirmed the facts version this rebuild would serve. */
  | "facts_unconfirmed"
  /** KK6-F5: a paid tenant, and its subscription or confirmations cannot be read now. Fail closed. */
  | "facts_confirm_unavailable"
  /**
   * #114: the candidate came out byte-equal on the fixture replay channel. Replay
   * cannot change copy or brand, so a regenerate here can never clear what the
   * live model would. Refused after the build, recorded as an `unchanged` discard.
   */
  | "fixture_replay_unchanged"
  /** ADR-0041: a draft is asked for while a served owner photo is asked down. The photo change runs first. */
  | "owner_photo_change_pending";

export const REGENERATE_REFUSALS: readonly RegenerateRefusal[] = Object.freeze([
  "not_found",
  "no_email_sender",
  "no_reply_to",
  "no_recipient",
  "no_site_link",
  "notice_unapproved",
  "no_inputs",
  "variants_unreadable",
  "unrequested_removal",
  "owner_ledger_pending",
  "owner_photo_below_floor",
  "pin_refused",
  "facts_unconfirmed",
  "facts_confirm_unavailable",
  "fixture_replay_unchanged",
  "owner_photo_change_pending",
]);

/**
 * Why a built candidate was discarded: the db provider's closed list,
 * `REGENERATE_DISCARD_REASONS`, stored as is (compliance condition CF3,
 * sprint gg). `qa_failed`, `stale` and `unchanged`, plus ruling B1's two
 * (`OwnerPhotoDiscard`), each stored under its own name, never as
 * `qa_failed`.
 */
export type RegenerateDiscardOutcome = RegenerateDiscardReason;

/**
 * Ruling B1's discards: the candidate would drop a served owner photo the
 * owner did not ask to take down. `owner_photo_below_floor` when the size
 * floor of its position is why (docs/05 section 7), else
 * `owner_photo_unplaceable` (the new plan has no position for it).
 */
export type OwnerPhotoDiscard = Extract<RegenerateDiscardReason, "owner_photo_unplaceable" | "owner_photo_below_floor">;

/** What happened to the G1 notice after a swap. `not_claimed`: no customer to tell. */
export type NoticeOutcome = { readonly status: "sent" } | { readonly status: "not_claimed" } | { readonly status: "failed"; readonly error: string };

/**
 * What a first generation (nothing served) settled as, from generate-on-request.
 * `failed` is a QA gate failure; `errored` is a thrown error (a model or
 * provider error, for one), so the banner never calls a crash a QA failure.
 */
export type FirstGenerationStatus = "ready" | "pending" | "failed" | "errored" | "not_found";

export type RegenerateOutcome =
  | {
      readonly kind: "refused";
      readonly reason: RegenerateRefusal;
      /**
       * Set only for a refusal after a build (`fixture_replay_unchanged`): the
       * candidate was recorded as an `unchanged` discard with this spend, so the
       * caller audits it as the recorded write it is (ADR-0024 condition 2).
       */
      readonly recorded?: { readonly costUsd: number; readonly ms: number };
    }
  | { readonly kind: "in_progress" }
  | { readonly kind: "first_generation"; readonly clearedFailure: boolean; readonly status: FirstGenerationStatus }
  | {
      readonly kind: "promoted";
      readonly ref: string;
      /** The promoted version's `created_at`: the notice's `{rebuilt_on}`, kept so a failed notice can be re-sent (G2). */
      readonly createdAt: string;
      readonly claimed: boolean;
      readonly costUsd: number;
      readonly ms: number;
      readonly notice: NoticeOutcome;
      /** The owner photos carried into the new version (ADR-0023 decision 7). Absent when none were served. */
      readonly ownerPhotosKept?: readonly string[];
      /** A requested takedown the swap carried out, and how its ledger rows and removal email went. */
      readonly ownerTakedown?: OwnerChangeFinish & { readonly removed: readonly string[] };
    }
  | {
      /** ADR-0041: an unpublished draft was written beside the served site. Nothing served changed. */
      readonly kind: "drafted";
      readonly ref: string;
      readonly basedOn: string;
      readonly costUsd: number;
      readonly ms: number;
      readonly ownerPhotosKept?: readonly string[];
    }
  | {
      readonly kind: "discarded";
      readonly reason: RegenerateDiscardOutcome;
      readonly costUsd: number;
      readonly ms: number;
      /** Blockers the gate found; 0 for stale and unchanged. */
      readonly blockers: number;
    };

/** The transactional sender, as the G1 notice needs it. */
export interface NoticeSender {
  send(message: EmailMessage): Promise<void>;
}

export interface RegenerateDeps {
  readonly prospect: (slug: string) => Promise<ProspectRecord | null>;
  readonly readServed: (slug: string) => Promise<ServedSite | null>;
  readonly promote: (slug: string, args: PromoteInput) => Promise<PromoteResult>;
  readonly recordDiscard: (slug: string, discard: RegenerateDiscardRecord) => Promise<void>;
  /**
   * Nothing served: clear any recorded failure and run generate-on-request.
   * Its own incomplete-write contract (a clear that landed, then a throw) is
   * the caller's (`src/app/_lib/ops/generation-write.ts`).
   */
  readonly firstGeneration: (slug: string) => Promise<{ clearedFailure: boolean; status: FirstGenerationStatus }>;
  /** True when the tenant's subscription state is not `none`. */
  readonly claimed: (slug: string) => Promise<boolean>;
  /** The claimed account's address, or null. */
  readonly recipient: (slug: string) => Promise<string | null>;
  /** The INV-14 B5 site link. Throws when none can be made. */
  readonly siteLink: (slug: string) => Promise<string>;
  /** Null when no transactional sender can reach a customer. */
  readonly email: NoticeSender | null;
  /** The watched inbox, or null. */
  readonly replyTo: string | null;
  /** The generation's channel label; also configures the model provider. */
  readonly channel: () => string;
  readonly stockPort: StockLibraryPort | null;
  /** The tenant's stock media rows, for the credit check. */
  readonly stockMedia?: (slug: string) => Promise<RenderedGateContext["media"]>;
  /** Compliance's approval of the notice wording. Defaults to `G1_NOTICE_APPROVED`. */
  readonly noticeApproved?: boolean;
  /**
   * The photo promote's dependencies (`promoteDepsFor`), resolved only when
   * the served version shows owner photos: the live rows and grants, the
   * variant bytes, and for a requested takedown the ledger and the photo
   * email. Absent, or throwing (no bytes store in this process), a served
   * photo cannot be read, so the regenerate refuses `variants_unreadable`.
   */
  readonly ownerPhotos?: () => PromoteDeps;
  /**
   * KK6-F5: null when the rebuild may go on, else why a paid tenant's rebuild
   * of these facts is refused. Defaults to `paidFactsRefusal`, which refuses
   * nothing while `FACT_CONFIRM_STEP_ENABLED` is false (`./facts-confirmed.ts`).
   */
  readonly factsConfirmation?: (slug: string, facts: ProspectRecord["facts"]) => Promise<PaidFactsRefusal | null>;
  /**
   * ADR-0041: writes an unpublished fact-edit draft. Absent, the draft branch
   * is closed and KK6-F5 refuses as before.
   */
  readonly writeDraft?: (slug: string, draft: FactDraftInput) => Promise<FactDraft>;
  /** Defaults to `FACT_EDIT_DRAFTS_ENABLED`. */
  readonly draftsEnabled?: boolean;
  /** The candidate builder. Defaults to `buildCandidate`; a test may wrap it. */
  readonly build?: (req: CandidateRequest) => Promise<Candidate>;
  readonly now?: () => Date;
}

const running = new Set<string>();

/** True while this process runs a regenerate of `slug`. */
export function isRegenerating(slug: string): boolean {
  return running.has(slug);
}

export async function regenerateSite(slug: string, deps: RegenerateDeps): Promise<RegenerateOutcome> {
  // Claimed synchronously, before the first await, so two clicks in one
  // process cannot both pass this check.
  if (running.has(slug)) return { kind: "in_progress" };
  running.add(slug);
  try {
    return await regenerateOnce(slug, deps);
  } finally {
    running.delete(slug);
  }
}

export interface NoticeReady {
  readonly to: string;
  readonly replyTo: string;
  readonly siteUrl: string;
  readonly email: NoticeSender;
}

export type Preflight = { readonly ok: true; readonly notice: NoticeReady | null } | { readonly ok: false; readonly reason: RegenerateRefusal };

export type NoticeDeps = Pick<RegenerateDeps, "email" | "replyTo" | "recipient" | "siteLink" | "noticeApproved">;

/** The G1 notice's preflight: everything a send needs, or the refusal. Shared with the draft promote (`./fact-draft.ts`). */
export async function preflightNotice(slug: string, deps: NoticeDeps): Promise<Preflight> {
  if (!deps.email) return { ok: false, reason: "no_email_sender" };
  if (!deps.replyTo) return { ok: false, reason: "no_reply_to" };
  const to = await deps.recipient(slug);
  if (!to) return { ok: false, reason: "no_recipient" };
  let siteUrl: string;
  try {
    siteUrl = await deps.siteLink(slug);
  } catch {
    return { ok: false, reason: "no_site_link" };
  }
  if (!isSiteLinkOnly(siteUrl)) return { ok: false, reason: "no_site_link" };
  if (!(deps.noticeApproved ?? G1_NOTICE_APPROVED)) return { ok: false, reason: "notice_unapproved" };
  return { ok: true, notice: { to, replyTo: deps.replyTo, siteUrl, email: deps.email } };
}

const refused = (reason: RegenerateRefusal): RegenerateOutcome => ({ kind: "refused", reason });

async function regenerateOnce(slug: string, deps: RegenerateDeps): Promise<RegenerateOutcome> {
  const now = deps.now ?? (() => new Date());
  const record = await deps.prospect(slug);
  if (!record) return refused("not_found");

  const served = await deps.readServed(slug);
  if (!served) {
    // Decision 1: nothing can go down, so this is a first generation.
    const first = await deps.firstGeneration(slug);
    return { kind: "first_generation", clearedFailure: first.clearedFailure, status: first.status };
  }

  // 1. Preflight. Nothing is written and nothing is spent above the build.
  // KK6-F5 first: the candidate is built from the facts on record now, so
  // that is the version a paid owner must have confirmed.
  const unconfirmed = await (deps.factsConfirmation ?? paidFactsRefusal)(slug, record.facts);
  // ADR-0041: unconfirmed paid facts build an unpublished draft, never a swap.
  const drafting = unconfirmed === "facts_unconfirmed" && (deps.draftsEnabled ?? FACT_EDIT_DRAFTS_ENABLED) && deps.writeDraft !== undefined;
  if (unconfirmed && !drafting) return refused(unconfirmed);
  const claimed = await deps.claimed(slug);
  let notice: NoticeReady | null = null;
  if (claimed) {
    const pre = await preflightNotice(slug, deps);
    if (!pre.ok) return refused(pre.reason);
    notice = pre.notice;
    if (!served.inputs) return refused("no_inputs");
  }
  const servedIds = served.inputs ? idsOf(ownerMapOf(served.inputs)) : new Set<string>();
  let owners: OwnerReady | null = null;
  if (servedIds.size > 0 && served.inputs) {
    const pre = await preflightOwnerPhotos(slug, served.ref, served.inputs, servedIds, deps);
    if (!pre.ok) return refused(pre.reason);
    if (drafting && pre.ready.asked.length > 0) return refused("owner_photo_change_pending");
    owners = pre.ready;
  }

  // 2. The candidate. A claimed tenant keeps its look (INV-20). No owner
  // photo source, ever, on this branch (GP1).
  const startedAt = now();
  const channel = deps.channel();
  const build = deps.build ?? buildCandidate;
  let candidate: Candidate;
  try {
    candidate = await build({
      slug,
      record,
      stockPort: deps.stockPort,
      channel,
      startedAt,
      now,
      tier: await planTierFor(slug),
      ...(claimed && served.inputs ? { pin: served.inputs.presentation } : {}),
    });
  } catch (err) {
    if (isGenerationPinError(err)) return refused("pin_refused");
    throw err;
  }

  const discard = async (
    reason: RegenerateDiscardOutcome,
    extra: { detail?: string; qaReport?: Record<string, unknown>; planJson?: Record<string, unknown>; blockers?: number } = {},
  ): Promise<RegenerateOutcome> => {
    // Every reason, ruling B1's two included, is stored under its own name (CF3).
    const detail = extra.detail;
    await deps.recordDiscard(slug, {
      reason,
      ...(detail ? { detail } : {}),
      costUsd: candidate.costUsd,
      ms: candidate.ms,
      startedAt: candidate.startedAt,
      finishedAt: candidate.finishedAt,
      ...(extra.qaReport ? { qaReport: extra.qaReport } : {}),
      ...(extra.planJson ? { planJson: extra.planJson } : {}),
    });
    return { kind: "discarded", reason, costUsd: candidate.costUsd, ms: candidate.ms, blockers: extra.blockers ?? 0 };
  };

  if (candidate.status === "qa_failed") {
    const blockers = candidate.qa.findings.filter((f) => f.severity === "blocker");
    return discard("qa_failed", {
      detail: blockerDetail("pipeline gate", blockers.map((f) => f.rule)),
      qaReport: { channel, passed: false, metrics: candidate.qa.metrics, findings: candidate.qa.findings, ...(candidate.blocked ? { blocked: candidate.blocked } : {}) },
      planJson: { ...candidate.plan },
      blockers: blockers.length,
    });
  }

  // 3. The carry-forward: the promote's re-dress over the LIVE rows, served photos only, no model call.
  let site = candidate.site;
  let carried: { map: OwnerPhotoMap; rows: ReadonlyMap<string, OwnerMediaRow> } | null = null;
  const ctx = { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) };
  if (owners) {
    const offered = buildOwnerMap(site.inputs.plan.pack, owners.carry, servedIds);
    const map = placedOwnerMap(site.inputs, ctx, offered);
    const inputs: StoredSiteInputs = { ...site.inputs, ownerPhotos: map };
    site = { ...site, inputs, pages: renderFromInputs(inputs, ctx) };
    carried = { map, rows: new Map(owners.carry.map((r) => [r.id, r])) };
  }

  // 4. Ruling B1, over the exact bytes a swap would serve: a served photo
  // leaves the site only when the owner asked, or as the other half of the
  // served pair whose half he asked down (the promote's own shared test,
  // `removalCause`, read live now).
  const drawn = mediaIdsIn(site.pages);
  const dropped = [...servedIds].filter((id) => !drawn.has(id)).sort();
  const servedMap = served.inputs ? ownerMapOf(served.inputs) : {};
  const unasked: string[] = [];
  const causes = new Map<string, RemovalCause>();
  for (const id of dropped) {
    const cause = owners ? await removalCause(slug, id, servedMap, owners.deps.tables) : null;
    if (cause) causes.set(id, cause);
    else unasked.push(id);
  }
  if (unasked.length > 0) {
    const kinds = Object.values(servedMap).filter((p) => unasked.includes(p!.mediaId)).map((p) => p!.slot);
    const live = new Map((owners?.carry ?? []).map((r) => [r.id, r]));
    const floors = unasked
      .map((id) => ({ id, floor: served.inputs ? servedFloorProblem(site.inputs.plan.pack, servedMap, id, live) : null }))
      .filter((f): f is { id: string; floor: string } => f.floor !== null);
    const leave = `${unasked.length} served owner photo${unasked.length === 1 ? "" : "s"} (${[...new Set(kinds)].sort().join(", ")}) would leave the site unasked: ${unasked.join(", ")}`;
    return discard(floors.length > 0 ? "owner_photo_below_floor" : "owner_photo_unplaceable", {
      detail: floors.length > 0 ? `${leave}; under the size floor: ${floors.map((f) => `${f.id} ${f.floor}`).join("; ")}` : leave,
      planJson: { ...site.inputs.plan },
      blockers: unasked.length,
    });
  }
  // What comes down is exactly what the owner asked to come down. Named on the
  // version, so a ledger write that fails after the swap is finished by a
  // promote re-run (`ownerLedgerUnfinished`).
  const removed = dropped;
  const pairPartners = pairPartnersOf(causes);
  if (removed.length > 0) {
    site = { ...site, inputs: { ...site.inputs, ownerChange: { added: [], removed, ...(pairPartners.length > 0 ? { pairPartners } : {}) } } };
  }

  // 5. The full gate over exactly what would be served.
  const media = deps.stockMedia ? await deps.stockMedia(slug) : undefined;
  const gated = carried
    ? gateOwnerPhotos({ inputs: site.inputs, pages: site.pages, record, map: carried.map, rows: carried.rows, ...(media ? { media } : {}) })
    : gateServedBytes({
        inputs: site.inputs,
        pages: site.pages,
        facts: record.facts,
        ...(record.proof ? { proof: record.proof } : {}),
        ...(media ? { media } : {}),
      });
  if (!gated.passed) {
    const blockers = gated.qa.findings.filter((f) => f.severity === "blocker");
    return discard("qa_failed", {
      detail: blockerDetail("served-bytes gate", blockers.map((f) => f.rule)),
      qaReport: { channel, ...gated.qa },
      planJson: { ...site.inputs.plan },
      blockers: blockers.length,
    });
  }

  // ADR-0041: the draft branch ends here. Written beside the served site,
  // never swapped, no notice. Byte-equal pages still make a draft: its stored
  // inputs name the new facts version, which is what the owner confirms.
  if (drafting) {
    const draft = await deps.writeDraft!(slug, {
      basedOn: served.ref,
      site: { pages: site.pages, inputs: site.inputs, generation: { ...site.generation, qa: gated.qa } },
    });
    return {
      kind: "drafted",
      ref: draft.ref,
      basedOn: draft.basedOn,
      costUsd: candidate.costUsd,
      ms: candidate.ms,
      ...(carried ? { ownerPhotosKept: [...idsOf(carried.map)].sort() } : {}),
    };
  }

  // 6. Nothing to swap. On fixture replay that is a refusal the operator can
  // act on, never a quiet discard: replay cannot change copy or brand (#114).
  if (samePages(site.pages, served.pages)) {
    if (channel === FIXTURE_REPLAY_CHANNEL) {
      await discard("unchanged", {
        detail: `the candidate's pages are byte-equal to the served pages on the ${FIXTURE_REPLAY_CHANNEL} channel, which cannot change copy; set ${LIVE_CHANNEL_ENV.join(", ")} for the live model`,
      });
      return { kind: "refused", reason: "fixture_replay_unchanged", recorded: { costUsd: candidate.costUsd, ms: candidate.ms } };
    }
    return discard("unchanged", { detail: "the candidate's pages are byte-equal to the served pages" });
  }

  // 7. The swap, through the one sanctioned replacement of a served site.
  const result = await deps.promote(slug, {
    replaces: served.ref,
    site: { pages: site.pages, inputs: site.inputs, generation: { ...site.generation, qa: gated.qa } },
  });
  if (result.outcome === "stale") return discard("stale", { detail: "another version was swapped in first; not retried" });

  // 8. A requested takedown the swap carried out: its ledger rows and removal
  // email, as the promote writes them. From here nothing throws.
  const takedown =
    owners && removed.length > 0
      ? {
          removed,
          ...(await finishOwnerChange(slug, result.ref, { added: [], removed, pairPartners }, carried ? idsOf(carried.map) : new Set(), record.facts.displayName, owners.deps)),
        }
      : null;

  // 9. The notice. The swap stands whatever happens.
  const noticeOutcome = await sendNotice(record, result.createdAt, notice, now);
  return {
    kind: "promoted",
    ref: result.ref,
    createdAt: result.createdAt,
    claimed,
    costUsd: candidate.costUsd,
    ms: candidate.ms,
    notice: noticeOutcome,
    ...(carried ? { ownerPhotosKept: [...idsOf(carried.map)].sort() } : {}),
    ...(takedown ? { ownerTakedown: takedown } : {}),
  };
}

interface OwnerReady {
  /** Served photos still approved under an unrevoked grant, variants readable: carried. */
  readonly carry: readonly OwnerMediaRow[];
  /** Served photos the owner asked to come down (withdrawn, or the grant revoked). */
  readonly asked: readonly string[];
  readonly deps: PromoteDeps;
}

type OwnerPreflight = { readonly ok: true; readonly ready: OwnerReady } | { readonly ok: false; readonly reason: RegenerateRefusal };

/**
 * Before any model call, read only: what becomes of each served owner photo,
 * from its LIVE row and grant, never from the stored map (a photo withdrawn
 * after the last promote is still in that map). The promote's step 2 rules:
 * approved under an unrevoked grant with a readable 640 WebP variant is
 * carried (an unreadable one refuses, ruling B1); withdrawn or revoked is a
 * requested takedown, which needs the photo email sendable; anything else
 * refuses `unrequested_removal`. Plus the served version's own ledger
 * finished.
 */
async function preflightOwnerPhotos(
  slug: string,
  ref: string,
  inputs: StoredSiteInputs,
  servedIds: ReadonlySet<string>,
  deps: RegenerateDeps,
): Promise<OwnerPreflight> {
  let owner: PromoteDeps;
  try {
    if (!deps.ownerPhotos) return { ok: false, reason: "variants_unreadable" };
    owner = deps.ownerPhotos();
  } catch {
    return { ok: false, reason: "variants_unreadable" };
  }
  const carry: OwnerMediaRow[] = [];
  const asked: string[] = [];
  const servedMap = ownerMapOf(inputs);
  for (const id of [...servedIds].sort()) {
    const row = await owner.tables.ownerMedia.getById(slug, id);
    const grant = row ? await owner.tables.sitePhotoGrants.getById(slug, row.consentGrantId) : null;
    if (row && row.reviewStatus === "approved" && grant && grant.revokedAt === null) {
      // The other half of the served pair whose half the owner asked down
      // is not carried: half a pair never renders, so it leaves with its
      // half, kept and still approved (the half-pair ruling, item 1). Its
      // variant is not read: a storage failure never blocks that takedown.
      if (await pairPartnerAsked(slug, id, servedMap, owner.tables)) {
        asked.push(id);
        continue;
      }
      if (!(await ownerVariantReadable(row, owner.bytes))) return { ok: false, reason: "variants_unreadable" };
      carry.push(row);
    } else if (await removalAsked(slug, id, owner.tables)) {
      asked.push(id);
    } else {
      return { ok: false, reason: "unrequested_removal" };
    }
  }
  // A served pair under the pair floor can be drawn by no plan: say so before spending.
  const live = new Map(carry.map((r) => [r.id, r]));
  for (const row of carry) {
    const kind = Object.values(servedMap).find((p) => p!.mediaId === row.id)?.slot;
    if ((kind === "job_before" || kind === "job_after") && servedFloorProblem(inputs.plan.pack, servedMap, row.id, live)) {
      return { ok: false, reason: "owner_photo_below_floor" };
    }
  }
  if (asked.length > 0) {
    // The takedown's removal email must be sendable, as the promote requires.
    if (!owner.email) return { ok: false, reason: "no_email_sender" };
    if (!owner.replyTo) return { ok: false, reason: "no_reply_to" };
    if (!(await owner.recipient(slug))) return { ok: false, reason: "no_recipient" };
    try {
      if (!isSiteLinkOnly(await owner.siteLink(slug))) return { ok: false, reason: "no_site_link" };
    } catch {
      return { ok: false, reason: "no_site_link" };
    }
  }
  if (ownerLedgerUnfinished(ref, inputs.ownerChange, await owner.review.siteActions.listBySlug(slug))) {
    return { ok: false, reason: "owner_ledger_pending" };
  }
  return { ok: true, ready: { carry, asked, deps: owner } };
}

export async function sendNotice(record: ProspectRecord, createdAt: string, notice: NoticeReady | null, now: () => Date): Promise<NoticeOutcome> {
  if (!notice) return { status: "not_claimed" };
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(record.slug, "transactional_email", record.facts);
  try {
    const message = composeSiteRebuiltEmail(
      {
        to: notice.to,
        replyTo: notice.replyTo,
        businessName: record.facts.displayName,
        rebuiltAt: createdAt,
        siteUrl: notice.siteUrl,
        timeZone: ownerTimeZone(record.facts.region),
      },
      now(),
    );
    await notice.email.send(message);
    return { status: "sent" };
  } catch (err) {
    return { status: "failed", error: errorClass(err) };
  }
}

function samePages(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

const LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** An error's class name, never its message (ADR-0024 decision 2). */
function errorClass(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  return LABEL.test(err.name) ? err.name : "Error";
}

/** One line for `last_error`: which gate and the rule names, never finding text (it can quote page copy). */
function blockerDetail(gate: string, rules: readonly string[]): string {
  const unique = [...new Set(rules)].map((r) => r.replace(/[^\w .:-]/g, "").slice(0, 60));
  const line = `${gate}, ${rules.length} blocker${rules.length === 1 ? "" : "s"}: ${unique.join(", ")}`;
  return line.length > 480 ? `${line.slice(0, 477)}...` : line;
}
