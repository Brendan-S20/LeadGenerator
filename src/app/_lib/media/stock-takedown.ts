import type { Finding } from "@/lib/pipeline/qa";
import { factsDigest, ownerMapOf, proofDigest, type StoredSiteInputs } from "@/app/_lib/sites/inputs";
import { renderFromInputs } from "@/app/_lib/sites/render";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { gateOwnerPhotos, idsOf, mediaIdsIn, ownerLedgerUnfinished, removalCause, gateLiveSwap, type LiveSwapPublish, type PromoteSites } from "@/app/_lib/photos/promote";
import type { ReviewTables } from "@/app/_lib/photos/review-tables";
import type { OwnerMediaRow, PhotoTables } from "@/app/_lib/photos/tables";
import type { LedgerRow } from "@/app/_lib/ops/customer-write";
import { StockReviewError, operatorName, withdrawStockPhotos } from "./stock-store";
import type { StockMediaRow, StockTables } from "./stock-tables";

/**
 * The stock takedown: INV-29 condition P3, compliance's standing W2, and the
 * P3 notice ruling of 2026-09-28 (sprint jj), conditions SR1 to SR7.
 *
 *   takedownStockPhoto          withdraw one approved library photo with its
 *                               closed reason code, then re-dress every
 *                               served site that draws it, in the same run;
 *   redressWithdrawnStockPhoto  the re-run for a photo already withdrawn: a
 *                               re-dress that was refused, failed its gate,
 *                               lost a race or threw, and any notice still
 *                               unsent;
 *   redressStockTenant          one tenant's re-dress;
 *   stockTakedownAttention      what still needs the operator (SR6), read
 *                               back from the ops_audit rows these write.
 *
 * REMOVAL ONLY (SR3). INV-29 bound 8 and ADR-0020 decision 3: a re-dress
 * carries stock forward or removes it, and never adds or swaps. The withdrawn
 * photo's refs are filtered out of the stored inputs and nothing is added, so
 * the page renders as the no-stock page, byte for byte (docs/05 section 12).
 * A site gains stock again only through a regeneration.
 *
 * THE SANCTIONED PATH (ADR-0019 decision 6, ADR-0017 amendment, ADR-0023). No
 * model call: the served version's stored inputs, withdrawn refs removed,
 * rendered again, held to the promote's full gate (`gateOwnerPhotos`, which is
 * `gateServedBytes` with the served owner photos handed over after a live
 * check), swapped in through `promote_site`'s compare and set. Every failure
 * leaves the served site as it was. The photo stopped serving at the withdraw
 * (`resolveStockVariant` refuses a withdrawn row), so a refused or failed
 * re-dress leaves a frame that 404s, never the photo; the needs-attention
 * entry is how the operator finds it (SR6).
 *
 * OWNER PHOTOS on the served site ride along unchanged, each checked against
 * its live row first (ruling B1's `removalCause`). A served owner photo since
 * withdrawn or revoked is an owner takedown this command does not carry out,
 * so the re-dress refuses `owner_change_pending` and names the photo promote.
 * A served version whose own owner-photo ledger is unfinished refuses
 * `owner_ledger_pending` (CF2).
 *
 * NO BILLING (SR4). The one account fact read is the stored subscription
 * state, injected, from which `claimed` (not `none`) and `plan` (`active`,
 * `paused` or `past_due`) come. This module imports no billing code, pinned
 * by `stock-takedown-closure.test.ts` for this file and its wiring.
 *
 * NO action_log ROW. A stock photo is never the customer's and a re-dress acts
 * under no consent grant (ADR-0023 decision 5's reading). The accountability
 * record is the act's one ops_audit row (ADR-0024), which also records the
 * reason (SR1, beside the library row), each tenant's outcome and each notice.
 *
 * THE CUSTOMER NOTICE (SR2, SR7) goes through `StockRemovedNoticeSender`,
 * whose process default builds integrations' `stock_photo_removed` message
 * and sends it through the transactional provider, gated by
 * `STOCK_REMOVED_NOTICE_APPROVED`. It is reached only for a claimed tenant
 * whose served version drew the photo (read from that version's placement
 * record, `inputs.stock`), only after that tenant's re-dress promoted, to the
 * stored account address, at most once per tenant per photo: a tenant whose
 * notice is recorded `sent` is never sent again. While the gate is shut the
 * send refuses `notice_unapproved` and every owed notice lists as unsent. The
 * withdraw is never held for the notice.
 */

// ---------------------------------------------------------------- reasons

/** Why a stock photo was withdrawn: exactly one of three codes, never free text (SR1). */
export const STOCK_WITHDRAW_REASONS = ["broke_photo_rules", "rights_request", "source_removed"] as const;
export type StockWithdrawReason = (typeof STOCK_WITHDRAW_REASONS)[number];

export function isStockWithdrawReason(value: unknown): value is StockWithdrawReason {
  return typeof value === "string" && (STOCK_WITHDRAW_REASONS as readonly string[]).includes(value);
}

/** The reason code, or a refusal that names the three codes and echoes nothing it was given. */
export function parseWithdrawReason(raw: unknown): StockWithdrawReason {
  if (isStockWithdrawReason(raw)) return raw;
  throw new StockReviewError(`A withdrawal needs exactly one reason code: --reason ${STOCK_WITHDRAW_REASONS.join(" | ")}.`);
}

/** The ops_audit action labels this module writes and reads. */
export const STOCK_TAKEDOWN_AUDIT = {
  withdraw: "stock.withdraw",
  redress: "stock.redress",
} as const;

/** The generation channel of a version a stock takedown swapped in. */
export const STOCK_REDRESS_CHANNEL = "stock_redress";

/** Subscription states that carry a plan and a bill (SR4). `paused` is honored if a store ever records it. */
const PLAN_STATES: ReadonlySet<string> = new Set(["active", "paused", "past_due"]);

export function planFromState(state: string): boolean {
  return PLAN_STATES.has(state);
}

// ----------------------------------------------------------------- notice

/** The P3 notice's facts, exactly the payload the ruling names. No message, no address, nothing from the photo record but its id. */
export interface StockRemovedNoticePayload {
  readonly tenantSlug: string;
  readonly stockPhotoId: string;
  /** The design map position the band held (`STOCK_POSITIONS`), which selects `position_line`. */
  readonly positionId: string;
  readonly reason: StockWithdrawReason;
  /** The library row's `withdrawnAt`, ISO. */
  readonly withdrawnAt: string;
  /** From confirmed `business_facts` (`displayName`). */
  readonly businessName: string;
  /** The tenant host with a share token, the one the account page shows. Must pass `isSiteLinkOnly`. */
  readonly siteUrl: string;
  /** True only for a stored subscription state of active, paused or past_due (SR4). */
  readonly plan: boolean;
}

/** SR7's named preflight refusals, a site link that cannot be made, and a composer that refused (SR5). */
export type StockNoticeRefusal =
  | "no_email_sender"
  | "no_reply_to"
  | "no_recipient"
  | "notice_unapproved"
  | "no_site_link"
  | "compose_refused"
  /**
   * The docs/03 P3 status ruling, F1: the photo is gone from the served
   * version, but another stock photo now sits at the position it held (a
   * regeneration's DRESS refilled the band), so body.6 ("We did not put
   * another photo in its place") would be false. No send path until growth
   * drafts a variant and compliance approves it.
   */
  | "position_refilled"
  /** F1: the tenant is owed a notice, but no placement record says where the photo sat, so body.3 and body.6 cannot be checked. */
  | "no_position";

export type StockRemovedSendOutcome = { readonly sent: true } | { readonly sent: false; readonly refusal: StockNoticeRefusal };

/**
 * THE SEAM. Integrations builds the `stock_photo_removed` composer and sender
 * in `src/lib/providers/email`; the platform wiring adapts it to this shape.
 * `to` is the stored account address. A refusal is returned by name, never
 * thrown; a throw is recorded as `failed:<ErrorClass>`.
 */
export interface StockRemovedNoticeSender {
  send(to: string, payload: StockRemovedNoticePayload): Promise<StockRemovedSendOutcome>;
}

/**
 * A sender that sends nothing and refuses `notice_unapproved`: the shape of
 * the gate, for tests and for a process with no transactional wiring. The
 * process default is `transactionalStockRemovedSender`
 * (`./stock-takedown-wiring.ts`). Every notice it refuses lists as unsent.
 */
export const stockRemovedNoticeNotWired: StockRemovedNoticeSender = {
  async send() {
    return { sent: false, refusal: "notice_unapproved" };
  },
};

/**
 * A notice's recorded state: `sent`; `not_claimed` (nothing is owed, INV-10);
 * `unsent:<refusal>` (SR7); `failed:<ErrorClass>` (a throw). The last two are
 * owed and listed until a later run records `sent`.
 */
export type NoticeState = "sent" | "not_claimed" | `unsent:${StockNoticeRefusal}` | `failed:${string}`;

export const noticeSettled = (state: string): boolean => state === "sent" || state === "not_claimed";

export interface NoticeDeps {
  /** The stored subscription state (`none`, `claimed`, `active`, `past_due`, `canceled`, ...). The only account fact read. */
  readonly subscriptionState: (slug: string) => Promise<string>;
  /** The stored account address, or null. */
  readonly recipient: (slug: string) => Promise<string | null>;
  /** The site link. Throws when none can be made. */
  readonly siteLink: (slug: string) => Promise<string>;
  readonly sender: StockRemovedNoticeSender;
}

// ---------------------------------------------------------------- redress

export type RedressRefusal =
  /** The served site was stored before its inputs were; only a regeneration can rebuild it. */
  | "no_inputs"
  /** The facts, proof or seed on record changed since the served version; a rebuild would change more than the photo. */
  | "inputs_changed"
  /** The served pages draw the photo but the stored inputs do not place it. */
  | "inputs_mismatch"
  /** A served owner photo has been withdrawn or its grant revoked; the photo promote carries that out first. */
  | "owner_change_pending"
  /** The served version's owner-photo ledger is unfinished (CF2); the photo promote finishes it first. */
  | "owner_ledger_pending";

export type RedressOutcome =
  | { readonly kind: "promoted"; readonly ref: string; readonly positionIds: readonly string[]; readonly businessName: string }
  /** `stockPositions`: the served version's placed stock positions, null when it has no stored inputs (F1's body.6 check). */
  | { readonly kind: "not_on_site"; readonly stockPositions: readonly string[] | null }
  | { readonly kind: "nothing_served" }
  | { readonly kind: "refused"; readonly reason: RedressRefusal; readonly detail: string }
  | { readonly kind: "qa_failed"; readonly blockers: number }
  | { readonly kind: "stale" }
  | { readonly kind: "failed"; readonly error: string };

/** Outcomes that leave nothing for the operator to do about the site. */
const SETTLED_REDRESS: ReadonlySet<string> = new Set(["promoted", "not_on_site", "nothing_served"]);

export const redressSettled = (label: string): boolean => SETTLED_REDRESS.has(label);

export interface RedressDeps {
  readonly stock: { readonly stockMedia: Pick<StockTables["stockMedia"], "listBySlug"> };
  /** The served site: read, compare-and-set swap, and the failure record beside it. */
  readonly sites: PromoteSites;
  readonly prospect: (slug: string) => Promise<ProspectRecord | null>;
  readonly owner: {
    readonly tables: Pick<PhotoTables, "sitePhotoGrants" | "ownerMedia">;
    readonly review: Pick<ReviewTables, "siteActions">;
  };
  readonly notice: NoticeDeps;
  /** Publishes the re-dressed version of a live site (`LiveSwapPublish`). Omitted, the swap writes no publish row. */
  readonly livePublish?: LiveSwapPublish;
  readonly now?: () => Date;
}

/** The withdrawal a re-dress carries out. */
export interface StockWithdrawal {
  readonly stockPhotoId: string;
  readonly reason: StockWithdrawReason;
  readonly withdrawnAt: string;
}

const LABEL = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

/** A thrown value as a label: the class, plus a label-shaped `kind`. Never the message (ADR-0024 decision 2). */
export function errorClassOf(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  const name = LABEL.test(err.name) ? err.name : "Error";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" && LABEL.test(kind) ? `${name}.${kind}` : name;
}

/** The label an outcome is recorded under in ops_audit. */
export function outcomeLabel(outcome: RedressOutcome): string {
  if (outcome.kind === "refused") return `refused:${outcome.reason}`;
  if (outcome.kind === "failed") return `failed:${outcome.error}`;
  return outcome.kind;
}

/**
 * One tenant's re-dress for a withdrawn library photo. Never throws: a throw
 * from any read or write is `failed`, and the served site is as it was unless
 * the swap completed (then the outcome is `promoted`). Sends nothing.
 */
export async function redressStockTenant(slug: string, stockPhotoId: string, deps: RedressDeps): Promise<TenantRedress> {
  let owed: OwedPosition | null = null;
  try {
    const outcome = await redressUnsafe(slug, stockPhotoId, deps, (o) => {
      owed = o;
    });
    return { outcome, owed };
  } catch (err) {
    return { outcome: { kind: "failed", error: errorClassOf(err) }, owed };
  }
}

/**
 * F1: the tenant's served version at this run carried the photo, so the
 * customer is owed a notice whatever the re-dress does. `positionId` is the
 * band it held, from the placement record, or null when the served version
 * draws it with no placement record (`no_inputs`, `inputs_mismatch`).
 */
export interface OwedPosition {
  readonly positionId: string | null;
}

export interface TenantRedress {
  readonly outcome: RedressOutcome;
  /** Null when the served version did not carry the photo (or could not be read). */
  readonly owed: OwedPosition | null;
}

async function redressUnsafe(slug: string, stockPhotoId: string, deps: RedressDeps, markOwed: (owed: OwedPosition) => void): Promise<RedressOutcome> {
  const now = deps.now ?? (() => new Date());
  const refuse = (reason: RedressRefusal, detail: string): RedressOutcome => ({ kind: "refused", reason, detail });

  const served = await deps.sites.readServed(slug);
  if (!served) return { kind: "nothing_served" };

  // The tenant's media ids minted from this library photo, any status (the
  // withdraw flipped them). They map the photo to what the served version's
  // placement record names; whether it is ON the site is read from that record.
  const media: readonly StockMediaRow[] = await deps.stock.stockMedia.listBySlug(slug);
  const photoIds = new Set(media.filter((m) => m.stockPhotoId === stockPhotoId).map((m) => m.id));
  const drawn = [...mediaIdsIn(served.pages)].filter((id) => photoIds.has(id));

  const inputs = served.inputs;
  if (!inputs) {
    if (drawn.length === 0) return { kind: "not_on_site", stockPositions: null };
    markOwed({ positionId: null });
    return refuse("no_inputs", "The served site was stored before its inputs were, so it cannot be rebuilt without a model. Regenerate it; DRESS picks only approved photos.");
  }
  const dropped = inputs.stock.filter((ref) => photoIds.has(ref.mediaId));
  if (dropped.length === 0) {
    if (drawn.length === 0) return { kind: "not_on_site", stockPositions: inputs.stock.map((ref) => ref.positionId) };
    markOwed({ positionId: null });
    return refuse("inputs_mismatch", "The served pages draw the photo but the stored inputs do not place it. Regenerate the site.");
  }
  // One photo sits at most once on a site (ADR-0020 decision 1): its position is owed a notice from here on.
  markOwed({ positionId: [...new Set(dropped.map((ref) => ref.positionId))].sort()[0] as string });

  const record = await deps.prospect(slug);
  if (!record || factsDigest(record.facts) !== inputs.factsSha256 || proofDigest(record.proof) !== inputs.proofSha256 || (record.seed ?? slug) !== inputs.seed) {
    return refuse("inputs_changed", "The facts, proof or seed on record changed since the served site was generated; a rebuild would change more than the photo. Regenerate the site.");
  }

  // Owner photos ride along unchanged, each checked live first (ruling B1).
  const servedMap = ownerMapOf(inputs);
  const rows = new Map<string, OwnerMediaRow>();
  for (const id of [...idsOf(servedMap)].sort()) {
    if (await removalCause(slug, id, servedMap, deps.owner.tables)) {
      return refuse("owner_change_pending", `An owner photo on the served site (${id}) is withdrawn or its grant revoked. Run the photo promote for this tenant first, then re-run this re-dress.`);
    }
    const row = await deps.owner.tables.ownerMedia.getById(slug, id);
    if (!row) return refuse("owner_change_pending", `An owner photo on the served site (${id}) has no media row. Run the photo promote for this tenant first.`);
    rows.set(id, row);
  }
  if (inputs.ownerChange && ownerLedgerUnfinished(served.ref, inputs.ownerChange, await deps.owner.review.siteActions.listBySlug(slug))) {
    return refuse("owner_ledger_pending", "The live version's owner-photo change has no complete action_log record. Run the photo promote for this tenant first; it finishes the ledger.");
  }

  // SR3: the served placement minus this photo's refs, nothing added. The
  // new version carries no owner change of its own.
  const { ownerChange: _servedChange, ...rest } = inputs;
  void _servedChange;
  const nextInputs: StoredSiteInputs = { ...rest, stock: inputs.stock.filter((ref) => !photoIds.has(ref.mediaId)) };
  const started = Date.now();
  const startedAt = now();
  const ctx = { facts: record.facts, ...(record.proof ? { proof: record.proof } : {}) };
  const pages = renderFromInputs(nextInputs, ctx);

  const gated = gateOwnerPhotos({
    inputs: nextInputs,
    pages,
    record,
    map: servedMap,
    rows,
    media: media.map((m) => ({ id: m.id, altText: m.altText, photographerName: m.photographerName, providerPageUrl: m.providerPageUrl })),
  });
  const stillDrawn = [...mediaIdsIn(pages)].filter((id) => photoIds.has(id));
  if (!gated.passed || stillDrawn.length > 0) {
    const findings: Finding[] =
      stillDrawn.length === 0
        ? gated.qa.findings
        : [...gated.qa.findings, { severity: "blocker", rule: "INV-29 P3 takedown-still-drawn", where: "stock", detail: "The re-dressed pages still draw the withdrawn photo." }];
    const blockers = findings.filter((f) => f.severity === "blocker");
    await deps.sites.recordFailure(slug, {
      error: `Stock takedown re-dress failed the QA gate: ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}.`,
      at: now().toISOString(),
      findings,
      mediaIds: [...photoIds].sort(),
    });
    return { kind: "qa_failed", blockers: blockers.length };
  }

  // A live site is published again when the re-dress passes the publish gate.
  // When it does not, the swap still happens: the withdrawn photo never stays.
  const onLive = await gateLiveSwap(deps.livePublish, slug, served.ref, { inputs: nextInputs, channel: STOCK_REDRESS_CHANNEL }, record, deps.owner.tables);
  const finishedAt = now();
  const result = await deps.sites.promote(slug, {
    replaces: served.ref,
    site: {
      pages,
      inputs: nextInputs,
      generation: {
        channel: STOCK_REDRESS_CHANNEL,
        costUsd: 0,
        ms: Date.now() - started,
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        qa: gated.qa,
      },
    },
  });
  if (result.outcome === "stale") return { kind: "stale" };
  if (onLive.refused.length > 0) {
    await deps.sites.recordFailure(slug, {
      error: `Stock takedown re-dress failed the QA gate: ${onLive.refused.length} blocker${onLive.refused.length === 1 ? "" : "s"}.`,
      at: now().toISOString(),
      findings: [...onLive.refused],
      mediaIds: [...photoIds].sort(),
    });
  }
  await onLive.publish?.(result.ref);
  return { kind: "promoted", ref: result.ref, positionIds: [...new Set(dropped.map((ref) => ref.positionId))].sort(), businessName: record.facts.displayName };
}

/**
 * One notice. Never throws. `not_claimed` for a tenant whose stored state is
 * `none` (INV-10: an unclaimed prospect gets nothing). A missing address or
 * site link refuses by name before the sender is reached (SR7).
 */
export async function sendStockRemovedNotice(
  slug: string,
  withdrawal: StockWithdrawal,
  positionId: string,
  businessName: string,
  deps: NoticeDeps,
): Promise<NoticeState> {
  try {
    const state = await deps.subscriptionState(slug);
    if (state === "none") return "not_claimed";
    const to = await deps.recipient(slug);
    if (!to) return "unsent:no_recipient";
    let siteUrl: string;
    try {
      siteUrl = await deps.siteLink(slug);
    } catch {
      return "unsent:no_site_link";
    }
    const outcome = await deps.sender.send(to, {
      tenantSlug: slug,
      stockPhotoId: withdrawal.stockPhotoId,
      positionId,
      reason: withdrawal.reason,
      withdrawnAt: withdrawal.withdrawnAt,
      businessName,
      siteUrl,
      plan: planFromState(state),
    });
    return outcome.sent ? "sent" : `unsent:${outcome.refusal}`;
  } catch (err) {
    return `failed:${errorClassOf(err)}`;
  }
}

// --------------------------------------------------------------- the acts

/** Writes one ops_audit row for the acting operator (bound by the caller). Never throws; false when the row did not land. */
export type TakedownAudit = (entry: { readonly action: string; readonly target: string; readonly detail: Readonly<Record<string, unknown>> }) => Promise<boolean>;

export interface TakedownDeps {
  readonly tables: StockTables;
  readonly redress: RedressDeps;
  /** The tenants whose rows came from this library photo, through the ops fence (`tenantsUsingStockPhotoForOps`). */
  readonly tenantsUsing: (stockPhotoId: string) => Promise<readonly string[]>;
  readonly audit: TakedownAudit;
  readonly now?: () => Date;
}

export interface TenantTakedown {
  readonly slug: string;
  readonly outcome: RedressOutcome;
  /** Null when no notice was attempted in this run. */
  readonly notice: NoticeState | null;
  /**
   * F1: set for every tenant owed a notice, from this run's placement record
   * or an earlier run's record, whatever the re-dress outcome. `positionId`
   * null means no placement record said where the photo sat.
   */
  readonly owed: OwedPosition | null;
}

export type TakedownReport =
  | { readonly kind: "not_found" | "wrong_status" | "refused"; readonly detail: string }
  | {
      readonly kind: "done";
      readonly reason: StockWithdrawReason;
      readonly withdrawnAt: string;
      /** Null when a step after the library withdraw threw before the tenants were known. */
      readonly tenants: readonly TenantTakedown[] | null;
      /** The step that threw after the library row was withdrawn, and its class. */
      readonly threw: { readonly step: "markTenantCopies" | "tenantsUsing"; readonly error: string } | null;
      readonly audited: boolean;
    };

/** What the ledger said about a tenant before this run: owed (with its position) and the latest notice state. */
interface PriorNotice {
  readonly owed: OwedPosition | null;
  readonly state: string | null;
}

/**
 * The notice for a tenant whose served version no longer draws the photo,
 * owed from an earlier run (F1, and the retry after an earlier promote). The
 * body.6 check first: v1 says nothing was put in its place, so it goes only
 * when the served version places no stock at that position.
 */
async function noticeAfterRemoval(
  slug: string,
  withdrawal: StockWithdrawal,
  owed: OwedPosition,
  stockPositions: readonly string[] | null,
  deps: RedressDeps,
): Promise<NoticeState> {
  // An unclaimed prospect is owed nothing (INV-10), refilled band or not.
  try {
    if ((await deps.notice.subscriptionState(slug)) === "none") return "not_claimed";
  } catch (err) {
    return `failed:${errorClassOf(err)}`;
  }
  if (owed.positionId === null || stockPositions === null) return "unsent:no_position";
  if (stockPositions.includes(owed.positionId)) return "unsent:position_refilled";
  const record = await deps.prospect(slug).catch(() => null);
  if (!record) return "failed:NoProspectRecord";
  return sendStockRemovedNotice(slug, withdrawal, owed.positionId, record.facts.displayName, deps.notice);
}

async function takedownAll(
  slugs: readonly string[],
  withdrawal: StockWithdrawal,
  deps: RedressDeps,
  prior: ReadonlyMap<string, PriorNotice> = new Map(),
): Promise<TenantTakedown[]> {
  const out: TenantTakedown[] = [];
  for (const slug of [...new Set(slugs)].sort()) {
    const { outcome, owed: owedNow } = await redressStockTenant(slug, withdrawal.stockPhotoId, deps);
    const before = prior.get(slug);
    // F1: owed from this run's placement record, else from an earlier run's.
    const owed = owedNow ?? before?.owed ?? null;
    if (before?.state && noticeSettled(before.state)) {
      // SR2: once per tenant per photo. A recorded sent (or not owed) is final.
      out.push({ slug, outcome, notice: null, owed });
      continue;
    }
    if (outcome.kind === "promoted") {
      // The swap removed only this photo's ref, so nothing sits at its position.
      const positionId = outcome.positionIds[0] as string;
      out.push({ slug, outcome, notice: await sendStockRemovedNotice(slug, withdrawal, positionId, outcome.businessName, deps.notice), owed: owed ?? { positionId } });
      continue;
    }
    if (outcome.kind === "not_on_site" && owed) {
      // Owed from an earlier run (a refused re-dress the operator fixed by
      // regenerating, or a promote whose notice did not go).
      out.push({ slug, outcome, notice: await noticeAfterRemoval(slug, withdrawal, owed, outcome.stockPositions, deps), owed });
      continue;
    }
    out.push({ slug, outcome, notice: null, owed });
  }
  return out;
}

function tenantDetail(tenants: readonly TenantTakedown[]): Record<string, unknown> {
  const redress: Record<string, string> = {};
  const notices: Record<string, string> = {};
  const positions: Record<string, string> = {};
  const refs: Record<string, string> = {};
  for (const t of tenants) {
    redress[t.slug] = outcomeLabel(t.outcome);
    if (t.notice !== null) notices[t.slug] = t.notice;
    // F1: every owed tenant, whatever the outcome; "" when no placement record said where.
    if (t.owed !== null) positions[t.slug] = t.owed.positionId ?? "";
    if (t.outcome.kind === "promoted") refs[t.slug] = t.outcome.ref;
  }
  return { tenants: tenants.length, redress, notices, positions, refs };
}

/** Calls `done` once `method` on `target` has resolved, without forking the store function that calls it. */
function tracked<T extends object>(target: T, method: string, done: () => void): T {
  return new Proxy(target, {
    get(t, prop, receiver) {
      const value: unknown = Reflect.get(t, prop, receiver);
      if (typeof value !== "function") return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (prop !== method) return fn.bind(t);
      return async (...args: unknown[]) => {
        const out = await fn.apply(t, args);
        done();
        return out;
      };
    },
  });
}

/**
 * The takedown: withdraw one approved library photo with its reason, then
 * re-dress every served site that draws it and send each owed notice, in the
 * same run (the stock twin of slice B's B4, and SR6's "each re-dress in the
 * same run as the withdraw"). The reason code is checked before anything is
 * written (SR1). Once the library row is withdrawn the act writes its one
 * ops_audit row (`stock.withdraw`) whatever happens after, naming the reason,
 * each tenant's outcome, each notice and the step that threw if one did
 * (ADR-0024 decision 1). A withdraw that recorded nothing writes no row.
 */
export async function takedownStockPhoto(
  input: { readonly stockPhotoId: string; readonly operator: string; readonly reason: unknown },
  deps: TakedownDeps,
): Promise<TakedownReport> {
  const reason = parseWithdrawReason(input.reason);
  const operator = operatorName(input.operator);
  const at = (deps.now ?? (() => new Date()))();
  const withdrawnAt = at.toISOString();

  let libraryWithdrawn = false;
  let tenantCopiesWithdrawn = false;
  const tables: StockTables = {
    stockPhotos: tracked(deps.tables.stockPhotos, "withdraw", () => {
      libraryWithdrawn = true;
    }),
    stockMedia: tracked(deps.tables.stockMedia, "markWithdrawn", () => {
      tenantCopiesWithdrawn = true;
    }),
  };
  const pack = (await deps.tables.stockPhotos.getById(input.stockPhotoId).catch(() => null))?.pack ?? null;

  let slugs: readonly string[] | null = null;
  let threw: { step: "markTenantCopies" | "tenantsUsing"; error: string } | null = null;
  try {
    const [result] = await withdrawStockPhotos([input.stockPhotoId], { operator, reason }, { tables, now: () => at, tenantsUsing: deps.tenantsUsing });
    if (!result) return { kind: "refused", detail: "nothing to withdraw" };
    if (result.outcome !== "done") return { kind: result.outcome, detail: result.detail };
    slugs = result.tenants ?? [];
  } catch (err) {
    if (!libraryWithdrawn) throw err;
    threw = { step: tenantCopiesWithdrawn ? "tenantsUsing" : "markTenantCopies", error: errorClassOf(err) };
  }

  const withdrawal: StockWithdrawal = { stockPhotoId: input.stockPhotoId, reason, withdrawnAt };
  const tenants = slugs === null ? null : await takedownAll(slugs, withdrawal, deps.redress);
  const detail: Record<string, unknown> = {
    pack,
    reason,
    withdrawnAt,
    ...(threw ? { [threw.step]: "threw", error: threw.error } : {}),
    ...(tenants ? tenantDetail(tenants) : {}),
  };
  const audited = await deps.audit({ action: STOCK_TAKEDOWN_AUDIT.withdraw, target: input.stockPhotoId, detail });
  return { kind: "done", reason, withdrawnAt, tenants, threw, audited };
}

export interface RedressRunDeps extends TakedownDeps {
  /** The `stock.withdraw` and `stock.redress` ops_audit rows for this photo, oldest first. */
  readonly ledger: (stockPhotoId: string) => Promise<readonly LedgerRow[]>;
}

export type RedressRunReport =
  | { readonly kind: "not_found" | "not_withdrawn" | "reason_unknown" | "reason_mismatch"; readonly detail: string }
  | {
      readonly kind: "done";
      readonly reason: StockWithdrawReason;
      readonly reasonSource: "row" | "recorded" | "operator";
      readonly tenants: readonly TenantTakedown[];
      readonly audited: boolean;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * JOIN POINT (integrations-engineer, `src/lib/providers/db/`): the library
 * row's `withdraw_reason` (migration 0020) as `StockPhotoRow.withdrawReason`.
 * Read defensively until the row type carries it.
 */
function rowReason(photo: object): StockWithdrawReason | null {
  const value = (photo as { withdrawReason?: unknown }).withdrawReason;
  return isStockWithdrawReason(value) ? value : null;
}

/**
 * The re-run for a photo already withdrawn: finishes the tenant-row flip a
 * failed takedown may have left (idempotent), lists the tenants again,
 * re-dresses each and retries each notice still unsent. The reason is the one
 * on the library row, else the one recorded on its `stock.withdraw` row; only
 * when neither can be read does it take the operator's `--reason`, and a
 * `--reason` that differs from the recorded one refuses. Writes one
 * `stock.redress` ops_audit row, which clears or keeps each needs-attention
 * entry.
 */
export async function redressWithdrawnStockPhoto(
  input: { readonly stockPhotoId: string; readonly operator: string; readonly reason?: unknown },
  deps: RedressRunDeps,
): Promise<RedressRunReport> {
  operatorName(input.operator);
  const given = input.reason === undefined ? null : parseWithdrawReason(input.reason);
  if (!UUID.test(input.stockPhotoId)) return { kind: "not_found", detail: "not a library id" };
  const photo = await deps.tables.stockPhotos.getById(input.stockPhotoId);
  if (!photo) return { kind: "not_found", detail: "no such library row" };
  if (photo.status !== "withdrawn" || !photo.withdrawnAt) return { kind: "not_withdrawn", detail: `is ${photo.status}; withdraw it with a reason code first` };

  const rows = await deps.ledger(input.stockPhotoId);
  const onRow = rowReason(photo);
  const recorded = onRow ?? recordedReasonFrom(rows, input.stockPhotoId);
  if (recorded && given && recorded !== given) return { kind: "reason_mismatch", detail: `the withdrawal was recorded as ${recorded}` };
  const reason = recorded ?? given;
  if (!reason) return { kind: "reason_unknown", detail: `no reason code is recorded for this withdrawal; pass --reason ${STOCK_WITHDRAW_REASONS.join(" | ")}` };
  const reasonSource = onRow ? "row" : recorded ? "recorded" : "operator";

  await deps.tables.stockMedia.markWithdrawn(input.stockPhotoId);
  const slugs = await deps.tenantsUsing(input.stockPhotoId);
  const tenants = await takedownAll(slugs, { stockPhotoId: input.stockPhotoId, reason, withdrawnAt: photo.withdrawnAt }, deps.redress, priorNotices(rows, input.stockPhotoId));
  const audited = await deps.audit({
    action: STOCK_TAKEDOWN_AUDIT.redress,
    target: input.stockPhotoId,
    detail: { pack: photo.pack, reason, reasonSource, withdrawnAt: photo.withdrawnAt, ...tenantDetail(tenants) },
  });
  return { kind: "done", reason, reasonSource, tenants, audited };
}

// --------------------------------------------------------- ledger reading

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function labels(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  return out;
}

const isTakedownRow = (row: LedgerRow, photo?: string): boolean =>
  (row.action === STOCK_TAKEDOWN_AUDIT.withdraw || row.action === STOCK_TAKEDOWN_AUDIT.redress) && (photo === undefined || row.target === photo);

/** The reason recorded with a withdrawal on its `stock.withdraw` row, or null. */
export function recordedReasonFrom(rows: readonly LedgerRow[], stockPhotoId: string): StockWithdrawReason | null {
  let reason: StockWithdrawReason | null = null;
  for (const row of rows) {
    if (row.action !== STOCK_TAKEDOWN_AUDIT.withdraw || row.target !== stockPhotoId) continue;
    const value = row.detail?.reason;
    if (isStockWithdrawReason(value)) reason = value;
  }
  return reason;
}

/** Each tenant's owed position and latest recorded notice for this photo (F1). */
function priorNotices(rows: readonly LedgerRow[], stockPhotoId: string): Map<string, PriorNotice> {
  const out = new Map<string, PriorNotice>();
  for (const row of rows) {
    if (!isTakedownRow(row, stockPhotoId) || !row.detail) continue;
    for (const [slug, position] of Object.entries(labels(row.detail.positions))) {
      const was = out.get(slug);
      out.set(slug, { owed: { positionId: position === "" ? null : position }, state: was?.state ?? null });
    }
    for (const [slug, state] of Object.entries(labels(row.detail.notices))) {
      out.set(slug, { owed: out.get(slug)?.owed ?? null, state });
    }
  }
  return out;
}

export interface StockTakedownAttentionRow {
  readonly stockPhotoId: string;
  /** Null when the takedown threw before its tenants were known. */
  readonly slug: string | null;
  /** `redress` when the site was not re-dressed; `notice` when a customer notice is unsent or failed. */
  readonly kind: "redress" | "notice";
  /** The recorded label (`refused:no_inputs`, `qa_failed`, `unsent:notice_unapproved`, `failed:SmtpError`, `tenants_unknown`). */
  readonly state: string;
  readonly at: string;
}

/**
 * SR6: what still needs the operator, by slug and photo, from the
 * `stock.withdraw` and `stock.redress` rows, oldest first. Per photo and
 * tenant the latest re-dress outcome decides: anything but promoted, not on
 * site or nothing served is listed. A notice is listed while its latest
 * recorded state is unsent or failed; a later row that attempted no notice
 * never clears it. A takedown that threw before its tenants were known is
 * listed with no slug until a re-run records them.
 */
export function stockTakedownAttention(rows: readonly LedgerRow[]): StockTakedownAttentionRow[] {
  const redress = new Map<string, { state: string; at: string }>();
  const notice = new Map<string, { state: string; at: string }>();
  const unknown = new Map<string, string>();
  const owed = new Map<string, string>();
  const key = (photo: string, slug: string) => `${photo} ${slug}`;
  for (const row of rows) {
    if (!isTakedownRow(row) || !row.detail) continue;
    const photo = str(row.target);
    if (!photo) continue;
    if (typeof row.detail.tenants !== "number") {
      if (row.detail.markTenantCopies === "threw" || row.detail.tenantsUsing === "threw") unknown.set(photo, row.at);
      continue;
    }
    unknown.delete(photo);
    for (const [slug, state] of Object.entries(labels(row.detail.redress))) redress.set(key(photo, slug), { state, at: row.at });
    for (const [slug, state] of Object.entries(labels(row.detail.notices))) notice.set(key(photo, slug), { state, at: row.at });
    for (const slug of Object.keys(labels(row.detail.positions))) if (!owed.has(key(photo, slug))) owed.set(key(photo, slug), row.at);
  }
  const out: StockTakedownAttentionRow[] = [];
  const split = (k: string) => k.split(" ") as [string, string];
  for (const [k, v] of redress) {
    if (redressSettled(v.state)) continue;
    const [photo, slug] = split(k);
    out.push({ stockPhotoId: photo, slug, kind: "redress", state: v.state, at: v.at });
  }
  for (const [k, v] of notice) {
    if (noticeSettled(v.state)) continue;
    const [photo, slug] = split(k);
    out.push({ stockPhotoId: photo, slug, kind: "notice", state: v.state, at: v.at });
  }
  // F1 item 3: an owed tenant whose site is settled but who has no notice recorded yet stays listed.
  for (const [k, at] of owed) {
    if (notice.has(k)) continue;
    const r = redress.get(k);
    if (r && !redressSettled(r.state)) continue;
    const [photo, slug] = split(k);
    out.push({ stockPhotoId: photo, slug, kind: "notice", state: "owed", at });
  }
  for (const [photo, at] of unknown) out.push({ stockPhotoId: photo, slug: null, kind: "redress", state: "tenants_unknown", at });
  return out.sort((a, b) => a.at.localeCompare(b.at) || (a.slug ?? "").localeCompare(b.slug ?? "") || a.kind.localeCompare(b.kind));
}
