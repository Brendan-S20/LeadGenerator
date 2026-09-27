import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { refusalBody } from "@/app/_lib/preview-gate";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { exportProfileSentence, exportSiteSentence } from "@/app/_lib/accounts/notices";
import { storeTenantFacts } from "@/app/_lib/photos/wiring";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import {
  billingGateOf,
  isBillingError,
  isTierId,
  subscriptionLifecycleFromEnv,
  tierById,
  type SubscriptionCancelTiming,
  type SubscriptionLifecycle,
} from "@/lib/providers/billing";
import {
  isOperatorCancelReason,
  isOperatorPauseReason,
  transactionalEmailFromEnv,
  type EmailMessage,
} from "@/lib/providers/email";
import type { SubscriptionCanceledByOperatorEmailData } from "@/lib/providers/email/templates";
import type { TransactionalEmail } from "@/lib/providers/types";
import type { OpsAccounts, OpsAuditEntry, ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";
import {
  CANCEL_NOTICE_APPROVED,
  composeCancelNotice,
  composePauseNotice,
  isCancelReason,
  isPauseReason,
  MAGIC_LINK_NOTICE_APPROVED,
  PAUSE_NOTICE_APPROVED,
  type CancelReason,
  type ComposedNotice,
  type PauseReason,
} from "./customer-write-copy";

/**
 * Console slice 6d, the customer lifecycle writes: pause a subscription,
 * cancel one, resend a sign-in link (ADR-0022 decision 6d; docs/03 INV-28
 * clause 5 amendment and the ruling of 2026-09-27, conditions L1 to L10;
 * ADR-0024; ADR-0025). Reached only from
 * `src/app/control/ops/subscriptions/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this receives the resolved write-capable operator
 * and never re-derives capability.
 *
 * What each condition is, here:
 *   L1  pause and cancel need the typed tenant slug; a mismatch bounces to the
 *       confirm page before any read, provider call or send. Resend takes a
 *       plain confirm.
 *   L2  one ops_audit row per completed write (reason, timing or resume date,
 *       billing mode, notice outcome; never a link, token, address or free
 *       text), through `recordOpsAudit`. A refusal, or a provider answer of
 *       `changed: false` with no held notice, writes no row and sends nothing.
 *   L3  `preflight` runs before any billing call and refuses by name.
 *   L4  pause refuses a canceled or cancel-scheduled subscription here, and an
 *       open invoice at the provider (`open_invoice`). The site keeps serving:
 *       nothing here touches it.
 *   L5  the notice composes from the provider's confirmation and sends after
 *       it; a failed send leaves the change, is recorded on the row, and is
 *       listed in needs-attention until a repeat of the same act sends it.
 *   L6  cancel timing is an explicit choice with no default. On
 *       `invoices_not_voided` the cancel landed, so it is audited with the
 *       notice held; a repeat that returns clean sends it. At period end
 *       refuses unless pending charges can be ruled out (below).
 *   L7  no action_log row: nothing here is an act on the customer's Google
 *       presence or owner photos, so no consent grant applies or is invented.
 *   L8  resend goes only to the stored account address, from the approved
 *       `magic_link` issue path; the operator never types, sees or chooses an
 *       address and never sees the link. 1 per account per 10 minutes and 3
 *       per rolling 24 hours, counted from ops_audit.
 *   L10 is the provider's (`BILLING_LIVE_ENABLED`, read at call time); the
 *       preflight's `billing_not_live` sits in front of it.
 *
 * PROVIDER GAPS, failing closed here until integrations closes them
 * (ADR-0025 "Owed, not built"):
 *   - Neither billing adapter refuses a pause on a cancel-scheduled
 *     subscription, so the platform refuses `cancel_pending` from its own
 *     record: a completed at-period-end cancel in ops_audit since the
 *     subscription's latest activation.
 *   - Neither adapter reports pending invoice items, so a cancel at period end
 *     refuses `pending_charges_unchecked` except against the fake, which has
 *     no invoice items at all.
 *   - `past_due` is read from the platform's subscription record, which the
 *     provider's `payment.failed` event sets; no direct provider status read
 *     exists.
 *   - The operator cancel email's structured `site` field has no `up` case, so
 *     a true record of the site cannot be built: the cancel refuses
 *     `notice_not_wired` until the provider type carries it.
 *   - ops_audit has no read in the postgres backing, so the ledger reader is
 *     unavailable there and every act refuses `ledger_unavailable`.
 */

export const CUSTOMER_WRITE_ACTIONS = ["pause", "cancel", "resend"] as const;
export type CustomerWriteAction = (typeof CUSTOMER_WRITE_ACTIONS)[number];

/** The ops_audit action labels this slice writes. */
export const LIFECYCLE_AUDIT_ACTIONS = {
  pause: "subscription.pause",
  cancel: "subscription.cancel",
  notice: "subscription.notice",
  resend: "account.signin_link",
} as const;

/** Every refusal, by name. The page explains each; none writes, calls a provider or sends. */
export type LifecycleRefusal =
  | "reason_required"
  | "timing_required"
  | "resume_required"
  | "payment_failed_needs_immediately"
  | "ledger_unavailable"
  | "no_subscription"
  | "no_recipient"
  | "no_email_sender"
  | "no_reply_to"
  | "billing_not_live"
  | "notice_unapproved"
  | "notice_not_wired"
  | "notice_facts_missing"
  | "subscription_canceled"
  | "cancel_pending"
  | "reason_unavailable"
  | "pending_charges_unchecked"
  | "outstanding_notice"
  | "rate_limited"
  | "open_invoice"
  | "no_subscription_at_provider"
  | "billing_error";

/** What the redirect reports after an act that reached the provider or the sender. */
export type LifecycleOutcome = "paused" | "canceled" | "held" | "notice_sent" | "unchanged" | "signin_sent";

/** The notice part of an audit row: sent, or the reason it was not. */
export type NoticeOutcome = "sent" | "send_failed" | "held_invoices_not_voided" | "notice_facts_missing";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BODY_BYTES = 4096;
const MAX_PAUSE_DAYS = 366;
const TEN_MINUTES_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const RESEND_PER_10_MIN = 1;
export const RESEND_PER_24_H = 3;

// ------------------------------------------------------------------ ledger

/** One ops_audit row as the lifecycle reads it back. */
export interface LedgerRow {
  readonly action: string;
  readonly target: string | null;
  readonly detail: Readonly<Record<string, unknown>> | null;
  /** When the row was written (ops_audit.at), ISO. */
  readonly at: string;
}

/**
 * The read half of ops_audit this slice needs: the rate limit (L8), the held
 * or failed notices (L5, L6) and the cancel-scheduled check (L4). Declared here
 * because `OpsAccounts` has no read; the postgres implementation is owed by
 * integrations (a select on `ops_audit`, which migration 0014 already grants
 * `service_role`). Until one is installed, `lifecycleLedger()` is null and
 * every lifecycle act refuses `ledger_unavailable`.
 */
export interface LifecycleLedger {
  /** Rows with one of `actions`, optionally for one target, at or after `since`, oldest first. */
  list(input: { readonly actions: readonly string[]; readonly target?: string; readonly since: Date }): Promise<readonly LedgerRow[]>;
}

let installedLedger: LifecycleLedger | null = null;

export function installLifecycleLedger(ledger: LifecycleLedger | null): void {
  installedLedger = ledger;
}

export function lifecycleLedger(): LifecycleLedger | null {
  return installedLedger;
}

/**
 * The reference ledger over an in-memory `OpsAccounts`: every appended row is
 * stamped with `at` and kept, so what the writer appends is what the reader
 * sees. Tests and files-mode tooling only; process-local, never the
 * internet-facing backing.
 */
export function recordingLedger(
  base: OpsAccounts,
  clock: () => Date = () => new Date(),
): { accounts: OpsAccounts; ledger: LifecycleLedger; rows: LedgerRow[] } {
  const rows: LedgerRow[] = [];
  const accounts: OpsAccounts = {
    ...base,
    appendAudit: async (entry: OpsAuditEntry) => {
      await base.appendAudit(entry);
      rows.push({
        action: entry.action,
        target: entry.target ?? null,
        detail: (entry.detail ?? null) as LedgerRow["detail"],
        at: clock().toISOString(),
      });
    },
  };
  const ledger: LifecycleLedger = {
    async list({ actions, target, since }) {
      return rows.filter((r) => actions.includes(r.action) && (target === undefined || r.target === target) && Date.parse(r.at) >= since.getTime());
    },
  };
  return { accounts, ledger, rows };
}

const NOTICE_ACTIONS = [LIFECYCLE_AUDIT_ACTIONS.pause, LIFECYCLE_AUDIT_ACTIONS.cancel, LIFECYCLE_AUDIT_ACTIONS.notice];

/** The facts a notice was (or will be) composed from, as stored on the row. Dates ISO. */
interface NoticeRecordFacts {
  readonly kind: "pause" | "cancel";
  readonly reason: string;
  readonly timing?: SubscriptionCancelTiming;
  readonly resumesAt?: string | null;
  readonly confirmedAt: string;
  readonly effectiveAt?: string;
  readonly billing: "test" | "live";
}

function noticeFactsOf(row: LedgerRow): NoticeRecordFacts | null {
  const d = row.detail;
  if (d === null || (d.kind !== "pause" && d.kind !== "cancel")) return null;
  if (typeof d.reason !== "string" || typeof d.confirmedAt !== "string" || (d.billing !== "test" && d.billing !== "live")) return null;
  return {
    kind: d.kind,
    reason: d.reason,
    ...(d.timing === "immediately" || d.timing === "at_period_end" ? { timing: d.timing } : {}),
    ...(typeof d.resumesAt === "string" || d.resumesAt === null ? { resumesAt: d.resumesAt as string | null } : {}),
    confirmedAt: d.confirmedAt,
    ...(typeof d.effectiveAt === "string" ? { effectiveAt: d.effectiveAt } : {}),
    billing: d.billing,
  };
}

/**
 * The tenant's notice still owed, or null: the latest pause, cancel or notice
 * row for the tenant, when its notice did not send. A later row that sent (a
 * follow-up, or a fresh act) clears it. This is what needs-attention lists.
 */
export async function outstandingNotice(ledger: LifecycleLedger, slug: string): Promise<LedgerRow | null> {
  const rows = await ledger.list({ actions: NOTICE_ACTIONS, target: slug, since: new Date(0) });
  const latest = rows.at(-1);
  if (!latest || latest.detail?.notice === "sent") return null;
  return noticeFactsOf(latest) === null ? null : latest;
}

export interface LifecycleAttention {
  readonly slug: string;
  readonly kind: "pause" | "cancel";
  readonly notice: string;
  readonly at: string;
}

/** Every tenant with a lifecycle notice still owed (L5, L6), oldest first. Null when the ledger cannot be read. */
export async function lifecycleNeedsAttention(ledger: LifecycleLedger | null = lifecycleLedger()): Promise<LifecycleAttention[] | null> {
  if (ledger === null) return null;
  let rows: readonly LedgerRow[];
  try {
    rows = await ledger.list({ actions: NOTICE_ACTIONS, since: new Date(0) });
  } catch {
    return null;
  }
  const latest = new Map<string, LedgerRow>();
  for (const row of rows) if (row.target) latest.set(row.target, row);
  const out: LifecycleAttention[] = [];
  for (const [slug, row] of latest) {
    const facts = noticeFactsOf(row);
    if (facts === null || row.detail?.notice === "sent") continue;
    out.push({ slug, kind: facts.kind, notice: String(row.detail?.notice ?? "unknown"), at: row.at });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

// -------------------------------------------------------------------- deps

/** The pieces a lifecycle act touches, injectable so the tests drive the real handler. */
export interface CustomerWriteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** The lifecycle the env selects, and whether it is the dev fake (files mode, no key). */
  readonly lifecycle: (env: Readonly<Record<string, string | undefined>>) => { lifecycle: SubscriptionLifecycle; fake: boolean };
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => TransactionalEmail | null;
  readonly ledger: () => LifecycleLedger | null;
  readonly loadRecord: (slug: string) => Promise<SubscriptionRecord>;
  /** From confirmed business facts, never typed. */
  readonly businessName: (slug: string) => Promise<string | null>;
  readonly approvals: { readonly pause: boolean; readonly cancel: boolean; readonly magicLink: boolean };
  /** The export site sentence for this tenant, by its domain record. */
  readonly exportSite: (slug: string) => string;
  /** The profile sentence, only with manager access to his Google Business Profile. */
  readonly exportProfile: (slug: string) => string | null;
  /**
   * The provider's structured record of the site for the operator cancel email,
   * for a site that is still up, or null when the provider type cannot say so.
   * Null today (PROVIDER GAPS above).
   */
  readonly cancelSiteRecord: () => SubscriptionCanceledByOperatorEmailData["site"] | null;
  readonly buildSignInMessage: typeof buildMagicLinkMessage;
  /** The ops_audit writer handed to `recordOpsAudit`; its default when absent. */
  readonly audit?: (entry: OpsAuditEntry) => Promise<void>;
}

export function defaultCustomerWriteDeps(): CustomerWriteDeps {
  const tenant = storeTenantFacts();
  return {
    env: process.env,
    now: () => new Date(),
    lifecycle: (env) => {
      let fake = false;
      const lifecycle = subscriptionLifecycleFromEnv(env, () => {
        fake = true;
        return currentFakeBilling().subscriptions;
      });
      return { lifecycle, fake };
    },
    sender: (env) => transactionalEmailFromEnv(env),
    ledger: () => lifecycleLedger(),
    loadRecord: (slug) => loadSubscription(slug),
    businessName: (slug) => tenant.businessName(slug),
    approvals: { pause: PAUSE_NOTICE_APPROVED, cancel: CANCEL_NOTICE_APPROVED, magicLink: MAGIC_LINK_NOTICE_APPROVED },
    // No domain is registered through us for any tenant today, and no domain
    // record exists in the code, so every tenant gets the no-domain sentence.
    exportSite: () => exportSiteSentence({ kind: "none" }),
    // No tenant has a Google Business Profile we hold manager access to (Phase 3).
    exportProfile: () => exportProfileSentence(false),
    cancelSiteRecord: () => null,
    buildSignInMessage: buildMagicLinkMessage,
  };
}

// --------------------------------------------------------------- responses

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function customerWriteRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

const listPath = (params: Record<string, string>) => `/ops/subscriptions?${new URLSearchParams(params).toString()}`;
const refusedPath = (slug: string, code: LifecycleRefusal) => listPath({ life: "refused", code, slug });
const confirmPath = (action: CustomerWriteAction, slug: string, extra: Record<string, string> = {}) =>
  `/ops/subscriptions/confirm?${new URLSearchParams({ action, slug, ...extra }).toString()}`;

async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

function isAction(value: string): value is CustomerWriteAction {
  return (CUSTOMER_WRITE_ACTIONS as readonly string[]).includes(value);
}

// ------------------------------------------------------------------ fields

type Fields =
  | { readonly action: "pause"; readonly reason: PauseReason; readonly resumesAt: Date | null }
  | { readonly action: "cancel"; readonly reason: CancelReason; readonly timing: SubscriptionCancelTiming }
  | { readonly action: "resend" };

/**
 * The form's closed choices. No field has a default: a missing reason, timing
 * or resume choice refuses by name. There is no free-text field to read.
 */
export function parseLifecycleFields(action: CustomerWriteAction, body: URLSearchParams, now: Date): Fields | LifecycleRefusal {
  if (action === "resend") return { action };
  const reason = body.get("reason");
  if (action === "pause") {
    if (!isPauseReason(reason)) return "reason_required";
    const resume = body.get("resume");
    if (resume === "until_resumed") return { action, reason, resumesAt: null };
    if (resume !== "resumes_on") return "resume_required";
    const day = body.get("resumeOn") ?? "";
    if (!DATE_ONLY.test(day)) return "resume_required";
    // 17:00 UTC is midday in Detroit in either season, so the provider's
    // timestamp reads back as the calendar day the operator chose.
    const resumesAt = new Date(`${day}T17:00:00.000Z`);
    if (Number.isNaN(resumesAt.getTime()) || resumesAt.toISOString().slice(0, 10) !== day) return "resume_required";
    if (resumesAt.getTime() <= now.getTime() || resumesAt.getTime() - now.getTime() > MAX_PAUSE_DAYS * DAY_MS) return "resume_required";
    return { action, reason, resumesAt };
  }
  if (!isCancelReason(reason)) return "reason_required";
  const timing = body.get("timing");
  if (timing !== "immediately" && timing !== "at_period_end") return "timing_required";
  if (reason === "payment_failed" && timing !== "immediately") return "payment_failed_needs_immediately";
  return { action, reason, timing };
}

// --------------------------------------------------------------- preflight

interface PreflightOk {
  readonly record: SubscriptionRecord;
  readonly to: string;
  readonly sender: TransactionalEmail;
  readonly ledger: LifecycleLedger;
  readonly businessName: string | null;
  readonly tierName: string | null;
  readonly replyTo: string | null;
  readonly outstanding: LedgerRow | null;
}

/** Whether the billing gate lets this deployment move a subscription at all (L3, L10). */
export function billingPreflight(env: Readonly<Record<string, string | undefined>>): "ok" | "billing_not_live" {
  const gate = billingGateOf(env);
  if (gate === "live") return "ok";
  let postgres = false;
  try {
    postgres = selectDataBackend(env) === "postgres";
  } catch {
    return "billing_not_live";
  }
  // The fake and Stripe test mode run in files mode and tests only: under the
  // database, where real customers live, nothing but live billing is accepted.
  if (postgres || gate === "live_disabled") return "billing_not_live";
  return "ok";
}

/** The latest activation of the subscription: its newest receipt, else its start. */
function activatedAt(record: SubscriptionRecord): number {
  const times = record.receipts.map((r) => Date.parse(r.at)).filter((t) => Number.isFinite(t));
  if (times.length > 0) return Math.max(...times);
  return record.startedAt ? Date.parse(record.startedAt) : 0;
}

/**
 * Everything checked before any billing call or send, each miss refused by
 * name with nothing written (L3). Also composes the notice once from
 * placeholder confirmation facts, so a missing fact refuses before money moves.
 */
export async function lifecyclePreflight(
  fields: Fields,
  slug: string,
  deps: CustomerWriteDeps,
  fake: boolean,
): Promise<PreflightOk | LifecycleRefusal> {
  const ledger = deps.ledger();
  if (ledger === null) return "ledger_unavailable";
  const record = await deps.loadRecord(slug);
  const now = deps.now();

  if (fields.action === "resend") {
    if (record.state === "none" || !record.ownerEmail) return "no_recipient";
    const sender = deps.sender(deps.env);
    if (sender === null) return "no_email_sender";
    if (!deps.approvals.magicLink) return "notice_unapproved";
    const businessName = await deps.businessName(slug);
    if (!businessName) return "notice_facts_missing";
    const recent = await ledger.list({ actions: [LIFECYCLE_AUDIT_ACTIONS.resend], target: slug, since: new Date(now.getTime() - DAY_MS) });
    const lastTen = recent.filter((r) => Date.parse(r.at) > now.getTime() - TEN_MINUTES_MS);
    if (recent.length >= RESEND_PER_24_H || lastTen.length >= RESEND_PER_10_MIN) return "rate_limited";
    return { record, to: record.ownerEmail, sender, ledger, businessName, tierName: null, replyTo: null, outstanding: null };
  }

  if (record.state === "none" || record.state === "claimed" || !record.activeSessionId) return "no_subscription";
  if (!record.ownerEmail) return "no_recipient";
  const sender = deps.sender(deps.env);
  if (sender === null) return "no_email_sender";
  const replyTo = watchedReplyTo(deps.env);
  if (replyTo === null) return "no_reply_to";
  if (billingPreflight(deps.env) !== "ok") return "billing_not_live";
  if (fields.action === "pause" ? !deps.approvals.pause : !deps.approvals.cancel) return "notice_unapproved";
  if (fields.action === "pause" ? !isOperatorPauseReason(fields.reason) : !isOperatorCancelReason(fields.reason)) return "notice_not_wired";
  if (fields.action === "cancel" && deps.cancelSiteRecord() === null) return "notice_not_wired";

  const outstanding = await outstandingNotice(ledger, slug);
  const held = outstanding ? noticeFactsOf(outstanding) : null;

  if (fields.action === "pause") {
    if (record.state === "canceled") return "subscription_canceled";
    const cancels = await ledger.list({ actions: [LIFECYCLE_AUDIT_ACTIONS.cancel], target: slug, since: new Date(activatedAt(record)) });
    if (cancels.some((r) => r.detail?.timing === "at_period_end")) return "cancel_pending";
    if (held && held.kind === "cancel") return "outstanding_notice";
  } else {
    if (held && (held.kind !== "cancel" || held.reason !== fields.reason || held.timing !== fields.timing)) return "outstanding_notice";
    if (fields.timing === "at_period_end" && record.state === "canceled") return "subscription_canceled";
    if (fields.reason === "payment_failed" && record.state !== "past_due" && !(held && held.reason === "payment_failed")) {
      return "reason_unavailable";
    }
    if (fields.timing === "at_period_end" && !fake) return "pending_charges_unchecked";
  }

  const businessName = await deps.businessName(slug);
  const tierName = record.tier && isTierId(record.tier) ? tierById(record.tier).name : null;
  try {
    if (fields.action === "pause") {
      composePauseNotice({ businessName, tierName, reason: fields.reason, pausedAt: now, resumesAt: fields.resumesAt, test: true, now });
    } else {
      composeCancelNotice({
        businessName,
        tierName,
        reason: fields.reason,
        timing: fields.timing,
        canceledAt: now,
        endsAt: now,
        site: "up",
        exportSite: deps.exportSite(slug),
        exportProfile: deps.exportProfile(slug),
        test: true,
        now,
      });
    }
  } catch {
    return "notice_facts_missing";
  }
  return { record, to: record.ownerEmail, sender, ledger, businessName, tierName, replyTo, outstanding };
}

// ------------------------------------------------------------ confirm view

/** What the confirm page shows before the operator types anything. No address, no link. */
export interface LifecycleConfirmView {
  readonly state: SubscriptionRecord["state"];
  readonly tierName: string | null;
  /** From the platform's record, set by the provider's payment.failed event. */
  readonly pastDue: boolean;
  /** A notice still owed for this tenant: a repeat must carry its reason and timing. */
  readonly held: { readonly kind: "pause" | "cancel"; readonly reason: string; readonly timing: SubscriptionCancelTiming | null; readonly notice: string } | null;
  /**
   * The preflight as it stands for the act's most permissive choices (for a
   * cancel, a held act's own choices when one is owed). A refusal here refuses
   * on submit too; a choice-dependent refusal (`pending_charges_unchecked`,
   * `reason_unavailable`) can still arrive on submit.
   */
  readonly preflight: LifecycleRefusal | null;
}

export async function lifecycleConfirmView(
  action: CustomerWriteAction,
  slug: string,
  deps: CustomerWriteDeps = defaultCustomerWriteDeps(),
): Promise<LifecycleConfirmView> {
  const record = await deps.loadRecord(slug);
  const tierName = record.tier && isTierId(record.tier) ? tierById(record.tier).name : null;
  const ledger = deps.ledger();
  let heldRow: LedgerRow | null = null;
  try {
    heldRow = ledger ? await outstandingNotice(ledger, slug) : null;
  } catch {
    heldRow = null;
  }
  const facts = heldRow ? noticeFactsOf(heldRow) : null;
  const held = facts
    ? { kind: facts.kind, reason: facts.reason, timing: facts.timing ?? null, notice: String(heldRow?.detail?.notice ?? "unknown") }
    : null;
  const fields: Fields =
    action === "resend"
      ? { action }
      : action === "pause"
        ? { action, reason: "customer_request", resumesAt: null }
        : held && held.kind === "cancel" && isCancelReason(held.reason) && held.timing
          ? { action, reason: held.reason, timing: held.timing }
          : { action, reason: "customer_request", timing: "immediately" };
  let preflight: LifecycleRefusal | null;
  try {
    const selected = fields.action === "resend" ? null : deps.lifecycle(deps.env);
    const pre = await lifecyclePreflight(fields, slug, deps, selected?.fake ?? false);
    preflight = typeof pre === "string" ? pre : null;
  } catch {
    preflight = "billing_error";
  }
  return { state: record.state, tierName, pastDue: record.state === "past_due", held, preflight };
}

// ----------------------------------------------------------------- notices

function composeFor(facts: NoticeRecordFacts, ok: PreflightOk, slug: string, deps: CustomerWriteDeps): EmailMessage {
  const now = deps.now();
  const test = facts.billing === "test";
  const confirmedAt = new Date(facts.confirmedAt);
  if (facts.kind === "pause") {
    const reason = facts.reason;
    if (!isPauseReason(reason) || !isOperatorPauseReason(reason)) throw new Error("pause reason outside the closed list");
    const resumesAt = facts.resumesAt ? new Date(facts.resumesAt) : null;
    const copy: ComposedNotice = composePauseNotice({ businessName: ok.businessName, tierName: ok.tierName, reason, pausedAt: confirmedAt, resumesAt, test, now });
    return {
      to: ok.to,
      replyTo: ok.replyTo as string,
      template: "subscription_paused_by_operator",
      data: {
        businessName: ok.businessName as string,
        tierName: ok.tierName as string,
        reason,
        pausedAt: confirmedAt,
        resumesAt,
        site: "stays_up",
        subject: copy.subject,
        text: copy.text,
        test,
      },
    };
  }
  const reason = facts.reason;
  const timing = facts.timing;
  const site = deps.cancelSiteRecord();
  if (!isCancelReason(reason) || !isOperatorCancelReason(reason) || timing === undefined || site === null || !facts.effectiveAt) {
    throw new Error("cancel notice facts incomplete");
  }
  const endsAt = new Date(facts.effectiveAt);
  const canceledAt = timing === "immediately" ? endsAt : confirmedAt;
  const copy = composeCancelNotice({
    businessName: ok.businessName,
    tierName: ok.tierName,
    reason,
    timing,
    canceledAt,
    endsAt,
    site: "up",
    exportSite: deps.exportSite(slug),
    exportProfile: deps.exportProfile(slug),
    test,
    now,
  });
  return {
    to: ok.to,
    replyTo: ok.replyTo as string,
    template: "subscription_canceled_by_operator",
    data: {
      businessName: ok.businessName as string,
      tierName: ok.tierName as string,
      reason,
      canceledAt,
      timing,
      endsAt,
      site,
      subject: copy.subject,
      text: copy.text,
      test,
    },
  };
}

/** Compose and send one notice. Never throws: the billing change has landed, so a failure is recorded, not raised. */
async function sendNotice(
  facts: NoticeRecordFacts,
  ok: PreflightOk,
  slug: string,
  deps: CustomerWriteDeps,
): Promise<{ notice: NoticeOutcome; noticeError?: string }> {
  let message: EmailMessage;
  try {
    message = composeFor(facts, ok, slug, deps);
  } catch (err) {
    return { notice: "notice_facts_missing", noticeError: thrownKind(err) };
  }
  try {
    await ok.sender.send(message);
    return { notice: "sent" };
  } catch (err) {
    return { notice: "send_failed", noticeError: thrownKind(err) };
  }
}

// ------------------------------------------------------------------ handler

export async function applyCustomerWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  deps: CustomerWriteDeps = defaultCustomerWriteDeps(),
): Promise<Response> {
  // CSRF, both halves, before the body is trusted for anything.
  if (!isSameOrigin(req)) return customerWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return customerWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return customerWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isAction(action) || !SLUG.test(slug)) return customerWriteRefusal();

  // L1. Pause and cancel need the typed slug, resend a plain confirm. A
  // mismatch bounces to the confirm page before any read or provider call.
  if (action === "resend" ? body.get("confirm") !== "1" : body.get("typedSlug") !== slug) {
    return seeOther(req, confirmPath(action, slug, action === "resend" ? {} : { refused: "typed_slug" }));
  }

  const now = deps.now();
  const fields = parseLifecycleFields(action, body, now);
  if (typeof fields === "string") return seeOther(req, confirmPath(action, slug, { refused: fields }));

  const selected = fields.action === "resend" ? null : deps.lifecycle(deps.env);
  const pre = await lifecyclePreflight(fields, slug, deps, selected?.fake ?? false);
  if (typeof pre === "string") return seeOther(req, refusedPath(slug, pre));

  const operatorId = gate.operator.id;
  const audit = (action: string, detail: Record<string, unknown>) =>
    recordOpsAudit({ operatorId, action, target: slug, detail }, deps.audit);

  if (fields.action === "resend") return resend(req, slug, pre, deps, audit);

  const lifecycle = (selected as { lifecycle: SubscriptionLifecycle }).lifecycle;
  const sessionId = pre.record.activeSessionId as string;

  if (fields.action === "pause") {
    let result;
    try {
      result = await lifecycle.pause({ sessionId, resumesAt: fields.resumesAt });
    } catch (err) {
      return seeOther(req, refusedPath(slug, billingRefusal(err)));
    }
    const confirmedAt = deps.now();
    const facts: NoticeRecordFacts = {
      kind: "pause",
      reason: fields.reason,
      resumesAt: result.resumesAt ? result.resumesAt.toISOString() : null,
      confirmedAt: confirmedAt.toISOString(),
      billing: result.test ? "test" : "live",
    };
    if (!result.changed) return followUp(req, slug, pre, deps, audit, "pause");
    const sent = await sendNotice(facts, pre, slug, deps);
    const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.pause, { ...facts, ...sent });
    return seeOther(req, withAuditFlag(listPath({ life: "paused", notice: sent.notice, slug }), audited));
  }

  let result;
  try {
    result = await lifecycle.cancel({ sessionId, timing: fields.timing });
  } catch (err) {
    // L6: the cancel LANDED but an open invoice was not voided, so "You won't
    // be charged again" is not yet true. Audit the recorded cancel with the
    // notice held; it lists in needs-attention until a repeat returns clean.
    if (isBillingError(err) && err.code === "invoices_not_voided") {
      if (pre.outstanding) return seeOther(req, listPath({ life: "held", slug }));
      const confirmedAt = deps.now().toISOString();
      const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.cancel, {
        kind: "cancel",
        reason: fields.reason,
        timing: fields.timing,
        confirmedAt,
        effectiveAt: confirmedAt,
        billing: pre.record.activeSessionId?.startsWith("cs_live_") ? "live" : "test",
        notice: "held_invoices_not_voided",
      });
      return seeOther(req, withAuditFlag(listPath({ life: "held", slug }), audited));
    }
    return seeOther(req, refusedPath(slug, billingRefusal(err)));
  }
  if (!result.changed) return followUp(req, slug, pre, deps, audit, "cancel", result.effectiveAt);
  const facts: NoticeRecordFacts = {
    kind: "cancel",
    reason: fields.reason,
    timing: result.timing,
    confirmedAt: deps.now().toISOString(),
    effectiveAt: result.effectiveAt.toISOString(),
    billing: result.test ? "test" : "live",
  };
  const sent = await sendNotice(facts, pre, slug, deps);
  const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.cancel, { ...facts, voidedInvoices: result.voidedInvoices, ...sent });
  return seeOther(req, withAuditFlag(listPath({ life: "canceled", notice: sent.notice, slug }), audited));
}

/**
 * A repeat of an act the provider answers `changed: false`. With a notice held
 * or failed for this tenant and act, the repeat is what finishes it (L5, L6):
 * compose from the stored facts (and, for a held cancel, the provider's clean
 * answer), send, and record the send as its own row. With nothing owed, it
 * writes nothing and sends nothing (L2).
 */
async function followUp(
  req: NextRequest,
  slug: string,
  pre: PreflightOk,
  deps: CustomerWriteDeps,
  audit: (action: string, detail: Record<string, unknown>) => Promise<boolean>,
  kind: "pause" | "cancel",
  effectiveAt?: Date,
): Promise<Response> {
  const held = pre.outstanding ? noticeFactsOf(pre.outstanding) : null;
  if (held === null || held.kind !== kind) return seeOther(req, listPath({ life: "unchanged", slug }));
  const facts: NoticeRecordFacts =
    held.kind === "cancel" && held.timing === "immediately" && effectiveAt ? { ...held, effectiveAt: effectiveAt.toISOString() } : held;
  const sent = await sendNotice(facts, pre, slug, deps);
  const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.notice, { ...facts, followUp: true, ...sent });
  return seeOther(req, withAuditFlag(listPath({ life: "notice_sent", notice: sent.notice, slug }), audited));
}

/** L8. The stored address only; the link is built, sent and never seen, logged or recorded. */
async function resend(
  req: NextRequest,
  slug: string,
  pre: PreflightOk,
  deps: CustomerWriteDeps,
  audit: (action: string, detail: Record<string, unknown>) => Promise<boolean>,
): Promise<Response> {
  let message;
  try {
    message = await deps.buildSignInMessage({
      email: pre.to,
      slug,
      businessName: pre.businessName as string,
      origin: originOf(req),
      now: deps.now(),
    });
  } catch {
    // Nothing was minted into a message or sent: a refusal, not an act.
    return seeOther(req, refusedPath(slug, "notice_facts_missing"));
  }
  let notice: NoticeOutcome = "sent";
  let noticeError: string | undefined;
  try {
    await pre.sender.send(message);
  } catch (err) {
    // A send that threw may still have been accepted upstream, so the attempt
    // is recorded and counts against the rate limit.
    notice = "send_failed";
    noticeError = thrownKind(err);
  }
  const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.resend, { notice, ...(noticeError ? { noticeError } : {}) });
  return seeOther(req, withAuditFlag(listPath({ life: "signin_sent", notice, slug }), audited));
}

/** A provider refusal, by name. Identifiers only: never the provider's message. */
function billingRefusal(err: unknown): LifecycleRefusal {
  if (!isBillingError(err)) {
    console.error(`[ops] subscription lifecycle call failed: ${thrownKind(err)}`);
    return "billing_error";
  }
  if (err.code === "open_invoice") return "open_invoice";
  if (err.code === "subscription_canceled") return "subscription_canceled";
  if (err.code === "no_subscription") return "no_subscription_at_provider";
  if (err.kind === "live_disabled" || err.kind === "not_configured") return "billing_not_live";
  return "billing_error";
}
