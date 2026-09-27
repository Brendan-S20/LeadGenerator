import { isGenerationPinError } from "@/lib/pipeline/run";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import type { RenderedGateContext } from "@/lib/pipeline/qa-rendered";
import type { EmailMessage } from "@/lib/providers/email/templates";
import type { RegenerateDiscardReason } from "@/lib/providers/db/types";
import { isSiteLinkOnly } from "@/app/_lib/photos/copy";
import { buildCandidate, type Candidate, type CandidateRequest } from "./candidate";
import { composeSiteRebuiltEmail, G1_NOTICE_APPROVED } from "./rebuilt-notice";
import { gateServedBytes } from "./served-gate";
import type { PromoteInput, PromoteResult, ProspectRecord, RegenerateDiscardRecord, ServedSite } from "./store";

/**
 * The operator regenerate. ADR-0023: a candidate is built beside the served
 * site and swapped in only on a clean gate, so a regenerate can never take a
 * live site down.
 *
 *   Nothing served (decision 1). A first generation: the caller's
 *   `firstGeneration` clears any `qa_failed` record and runs generate-on-
 *   request unchanged. Nothing can go down, and G1 does not reach it.
 *
 *   Something served (decisions 2 to 7), in this order:
 *     1. Preflight, before any model call, nothing written. For a CLAIMED
 *        tenant (subscription state not `none`), the G1 notice must be
 *        sendable: a transactional sender (`no_email_sender`), a watched
 *        reply-to (`no_reply_to`), the account address (`no_recipient`), a
 *        site link that is only a site link (`no_site_link`) and compliance's
 *        approval of the wording (`notice_unapproved`); and the served
 *        version must carry stored inputs to pin its look (`no_inputs`,
 *        INV-20). For every tenant, served owner photos refuse
 *        (`owner_photos_served`, decision 7): a fresh generation places none,
 *        and swapping it in would take down photos the owner never asked to
 *        remove (ruling B1).
 *     2. The candidate (`./candidate.ts`), store-free. A claimed tenant's is
 *        pinned to the served theme and presentation; a pin the pipeline
 *        refuses is refused here (`pin_refused`) before its first model call.
 *     3. The full gate (`./served-gate.ts`) over the exact bytes a swap
 *        would serve.
 *     4. Byte-equal to what is served: nothing to swap and nothing to tell.
 *     5. The swap, compare and set on the served ref (`promote_site`, or the
 *        files lock plus ref digest). `stale` means a photo promote or another
 *        regenerate swapped first; the candidate is discarded and NEVER
 *        retried against the new served version, which may carry a change it
 *        lacks.
 *     6. The G1 notice, only on `promoted` and only for a claimed tenant. A
 *        send that fails (or a fact the composer refuses) leaves the swap in
 *        place and comes back as the notice outcome, for the ops_audit row.
 *        No `action_log` row: a regenerate acts under no consent grant.
 *   A candidate that fails its gate, goes stale or is byte-equal is a
 *   DISCARD (decision 4): recorded with its spend through `recordDiscard`,
 *   never as `qa_failed`, so the served site keeps serving.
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
  | "owner_photos_served"
  | "pin_refused";

export const REGENERATE_REFUSALS: readonly RegenerateRefusal[] = Object.freeze([
  "not_found",
  "no_email_sender",
  "no_reply_to",
  "no_recipient",
  "no_site_link",
  "notice_unapproved",
  "no_inputs",
  "owner_photos_served",
  "pin_refused",
]);

/** What happened to the G1 notice after a swap. `not_claimed`: no customer to tell. */
export type NoticeOutcome = { readonly status: "sent" } | { readonly status: "not_claimed" } | { readonly status: "failed"; readonly error: string };

/** What a first generation (nothing served) settled as, from generate-on-request. */
export type FirstGenerationStatus = "ready" | "pending" | "failed" | "not_found";

export type RegenerateOutcome =
  | { readonly kind: "refused"; readonly reason: RegenerateRefusal }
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
    }
  | {
      readonly kind: "discarded";
      readonly reason: RegenerateDiscardReason;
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

interface NoticeReady {
  readonly to: string;
  readonly replyTo: string;
  readonly siteUrl: string;
  readonly email: NoticeSender;
}

type Preflight = { readonly ok: true; readonly notice: NoticeReady | null } | { readonly ok: false; readonly reason: RegenerateRefusal };

async function preflightNotice(slug: string, deps: RegenerateDeps): Promise<Preflight> {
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
  const claimed = await deps.claimed(slug);
  let notice: NoticeReady | null = null;
  if (claimed) {
    const pre = await preflightNotice(slug, deps);
    if (!pre.ok) return refused(pre.reason);
    notice = pre.notice;
    if (!served.inputs) return refused("no_inputs");
  }
  if (served.inputs && Object.keys(served.inputs.ownerPhotos).length > 0) return refused("owner_photos_served");

  // 2. The candidate. A claimed tenant keeps its look (INV-20).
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
      ...(claimed && served.inputs ? { pin: served.inputs.presentation } : {}),
    });
  } catch (err) {
    if (isGenerationPinError(err)) return refused("pin_refused");
    throw err;
  }

  const discard = async (
    reason: RegenerateDiscardReason,
    extra: { detail?: string; qaReport?: Record<string, unknown>; planJson?: Record<string, unknown>; blockers?: number } = {},
  ): Promise<RegenerateOutcome> => {
    await deps.recordDiscard(slug, {
      reason,
      ...(extra.detail ? { detail: extra.detail } : {}),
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
      qaReport: { channel, passed: false, metrics: candidate.qa.metrics, findings: candidate.qa.findings },
      planJson: { ...candidate.plan },
      blockers: blockers.length,
    });
  }

  // 3. The full gate over exactly what would be served.
  const site = candidate.site;
  const media = deps.stockMedia ? await deps.stockMedia(slug) : undefined;
  const gated = gateServedBytes({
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

  // 4. Nothing to swap.
  if (samePages(site.pages, served.pages)) return discard("unchanged", { detail: "the candidate's pages are byte-equal to the served pages" });

  // 5. The swap, through the one sanctioned replacement of a served site.
  const result = await deps.promote(slug, {
    replaces: served.ref,
    site: { pages: site.pages, inputs: site.inputs, generation: { ...site.generation, qa: gated.qa } },
  });
  if (result.outcome === "stale") return discard("stale", { detail: "another version was swapped in first; not retried" });

  // 6. The notice. From here nothing throws: the swap stands whatever happens.
  const noticeOutcome = await sendNotice(record, result.createdAt, notice, now);
  return { kind: "promoted", ref: result.ref, createdAt: result.createdAt, claimed, costUsd: candidate.costUsd, ms: candidate.ms, notice: noticeOutcome };
}

async function sendNotice(record: ProspectRecord, createdAt: string, notice: NoticeReady | null, now: () => Date): Promise<NoticeOutcome> {
  if (!notice) return { status: "not_claimed" };
  try {
    const message = composeSiteRebuiltEmail(
      { to: notice.to, replyTo: notice.replyTo, businessName: record.facts.displayName, rebuiltAt: createdAt, siteUrl: notice.siteUrl },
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
