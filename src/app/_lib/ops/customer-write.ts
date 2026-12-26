import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { refusalBody } from "@/app/_lib/preview-gate";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { billAmount } from "@/app/_lib/accounts/billing-lines";
import { exportProfileSentence, exportSiteSentence } from "@/app/_lib/accounts/notices";
import { ownerTimeZoneOf, pauseOf, PAUSE_UNKNOWN } from "@/app/_lib/accounts/tenant-state";
import { storeTenantFacts } from "@/app/_lib/photos/wiring";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import {
  billingGateOf,
  isBillingError,
  isTierId,
  subscriptionLifecycleFromEnv,
  tierById,
  type SubscriptionCancelTiming,
  type SubscriptionControls,
  type SubscriptionInspection,
} from "@/lib/providers/billing";
import { postgresLifecycleLedger } from "@/lib/providers/db";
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
import { readLostNotice, signLostNotice, type LostNotice } from "./lost-notice";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";
import { isLiveForOwner, unpublishTenant, type UnpublishCause, type UnpublishOutcome } from "@/app/_lib/publish/publish";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { listSubscriptionSlugs } from "@/app/_lib/billing/store";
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
 *   L4  pause refuses a canceled or cancel-scheduled subscription, an open
 *       invoice (`open_invoice`) and a draft one (`draft_invoice`, L4a), read
 *       from the provider. The site keeps serving at its private link; a
 *       published site leaves its public address (ADR-0034, `unpublishTenant`).
 *   L5  the notice composes from the provider's confirmation and sends after
 *       it; a failed send leaves the change, is recorded on the row, and is
 *       listed in needs-attention until a repeat of the same act sends it.
 *   L6  cancel timing is an explicit choice with no default. On
 *       `invoices_not_voided` the cancel landed, so it is audited with the
 *       notice held; a repeat that returns clean sends it. At period end
 *       refuses `pending_charges` while the provider reports pending items.
 *   L7  no action_log row: nothing here is an act on the customer's Google
 *       presence or owner photos, so no consent grant applies or is invented.
 *   L8  resend goes only to the stored account address, from the approved
 *       `magic_link` issue path; the operator never types, sees or chooses an
 *       address and never sees the link. 1 per account per 2 minutes and 10
 *       per rolling 24 hours, counted from ops_audit sends that went out
 *       (issue #103; a `send_failed` row does not count), under a hard
 *       ceiling of 30 attempts per rolling 24 hours that counts every row.
 *   L10 is the provider's (`BILLING_LIVE_ENABLED`, read at call time); the
 *       preflight's `billing_not_live` sits in front of it.
 *
 * THE PROVIDER'S READ (`subscriptions.inspect`, sprint ff wave 3). After the
 * local checks and before any write, the preflight reads the subscription at
 * the provider and refuses by name on what it says, so the operator sees the
 * reason before anything moves: `subscription_canceled`, `cancel_pending` (a
 * cancel scheduled anywhere, not only through this console; the ops_audit
 * check stays beside it), `open_invoice` (L4), `draft_invoice` (L4a) and, for a
 * cancel at period end, `pending_charges` (L6). `payment_failed` is offered
 * only while the provider says `past_due`. The adapters refuse the same codes
 * again at write time, so a change between the read and the write still
 * refuses. A failed read refuses: it never reads as "nothing found".
 *
 * THE CANCEL NOTICE'S SITE LINE follows the timing and the site's state (issue
 * #804, ADR-0034).
 * An immediate cancel takes the site down in this same request, before the
 * notice: `site_line.offline`, "Your site is offline now.", sent only when
 * that take-down did not fail (a failed one holds the notice, like a pause).
 * A cancel at period end takes nothing down now; the billing webhook
 * unpublishes when the plan ends. So a site that is live when the notice is
 * composed (`isLiveForOwner`, read fresh on every send) gets
 * `site_line.takedown_scheduled`, "Your site stays up until {site_off_on}.",
 * with the provider's end date, and one that is not live (never published,
 * taken offline, paused) gets `site_line.offline`. A state that cannot be read,
 * or a missing, unreadable or already-past date, refuses the notice.
 * `site_line.up` is never sent.
 *
 * A NOTICE THAT COULD NOT BE RECORDED (issue #809). When a landed pause or
 * cancel owes its notice and the ops_audit row saying so does not save, nothing
 * lists it, and a plain repeat reads as nothing owed (L2). The redirect then
 * carries a signed proof of that act (`lost`, `lost-notice.ts`), the banner says
 * the notice is not listed and links back to the confirm page, and the operator
 * ticks `owed` there. Only that proof and tick, for the same act and choices,
 * with no row for it in the ledger and the provider still in that state, make
 * the repeat finish it: the take-down runs again, the notice sends or is held,
 * and the act's missing row is written. Without the proof nothing is sent,
 * since the plan may have been changed by the owner or at Stripe.
 *
 * THE LEDGER. In postgres mode `lifecycleLedger()` installs the ops_audit
 * reader (`postgresLifecycleLedger`) on first use; files mode has no ops_audit
 * (no named operators exist there), so the ledger stays null and every act
 * refuses `ledger_unavailable`, as before.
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
  | "notice_facts_missing"
  | "subscription_canceled"
  | "cancel_pending"
  | "reason_unavailable"
  | "pending_charges"
  | "outstanding_notice"
  | "rate_limited"
  | "open_invoice"
  | "draft_invoice"
  | "no_subscription_at_provider"
  | "billing_error";

/** What the redirect reports after an act that reached the provider or the sender. */
export type LifecycleOutcome = "paused" | "canceled" | "held" | "notice_sent" | "unchanged" | "signin_sent";

/** The notice part of an audit row: sent, or the reason it was not. */
export type NoticeOutcome = "sent" | "send_failed" | "held_invoices_not_voided" | "held_unpublish_failed" | "notice_facts_missing";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BODY_BYTES = 4096;
const MAX_PAUSE_DAYS = 366;
const TWO_MINUTES_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The ops sign-in link limit (issue #103): loose enough that a lost or closed
 * link is never a dead end, tight enough that the inbox is not flooded. Only
 * sends that went out count (`detail.notice === "sent"`).
 */
export const RESEND_PER_2_MIN = 1;
export const RESEND_PER_24_H = 10;
/**
 * The hard ceiling beside it: every attempt, `send_failed` included, so a
 * send that threw but was accepted upstream cannot put unbounded live links
 * in the owner's inbox (compliance condition on #103, Product locked).
 */
export const RESEND_ATTEMPTS_PER_24_H = 30;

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
 * or failed notices (L5, L6), the cancel-scheduled check (L4) and the owed
 * site_rebuilt notices (G2). Declared here because `OpsAccounts` has no read;
 * the postgres implementation is `postgresLifecycleLedger` in the db provider
 * (a select on `ops_audit`, granted by migration 0014).
 */
export interface LifecycleLedger {
  /** Rows with one of `actions`, optionally for one target, at or after `since`, oldest first. */
  list(input: { readonly actions: readonly string[]; readonly target?: string; readonly since: Date }): Promise<readonly LedgerRow[]>;
}

let installedLedger: LifecycleLedger | null = null;
let autoLedger: LifecycleLedger | null | undefined;

/**
 * Install a ledger (a test's reference ledger, or a composition root's), or
 * null to return to the default selection. Clears the memoized default so a
 * test can switch backends.
 */
export function installLifecycleLedger(ledger: LifecycleLedger | null): void {
  installedLedger = ledger;
  autoLedger = undefined;
}

/**
 * The ledger in use: an installed one, else the default for the backend. Under
 * `DATA_BACKEND=postgres` that is `postgresLifecycleLedger()` over ops_audit,
 * installed through `installLifecycleLedger` on first use and memoized; files
 * mode, a misconfigured backend, or a client that cannot be built is null, and
 * every lifecycle act refuses `ledger_unavailable`. Resolved lazily so a build
 * or a files-mode process never constructs a database client.
 */
export function lifecycleLedger(): LifecycleLedger | null {
  if (installedLedger) return installedLedger;
  if (autoLedger !== undefined) return autoLedger;
  autoLedger = defaultLedgerForBackend();
  if (autoLedger !== null) {
    installLifecycleLedger(autoLedger);
    return installedLedger;
  }
  return autoLedger;
}

/** The default ledger for a backend; exported so the selection is tested without a database. */
export function defaultLedgerForBackend(
  env: Readonly<Record<string, string | undefined>> = process.env,
  make: () => LifecycleLedger = () => postgresLifecycleLedger(),
): LifecycleLedger | null {
  let backend: string;
  try {
    backend = selectDataBackend(env);
  } catch {
    return null;
  }
  if (backend !== "postgres") return null;
  try {
    return make();
  } catch (err) {
    console.error(`[ops] ops_audit ledger reader unavailable: ${thrownKind(err)}`);
    return null;
  }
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

/** The pieces the Stripe-side pause check reads beyond the publish record (issue #255 item 3). Absent, only the publish record is read. */
export interface PauseOwedDeps {
  readonly loadRecord: (slug: string) => Promise<SubscriptionRecord>;
  /** Whether the provider says the plan is paused right now. */
  readonly stripePaused: (slug: string, record: SubscriptionRecord) => Promise<boolean>;
}

const PAUSE_STATE_KEY = "pause_state_at:";

function defaultPauseOwedDeps(): PauseOwedDeps {
  return {
    loadRecord: (slug) => loadSubscription(slug),
    stripePaused: async (slug) => {
      const read = await pauseOf(slug);
      return read !== PAUSE_UNKNOWN && read !== null;
    },
  };
}

/** The provider's time of the newest pause-state update the webhook acted on (`pause_state_at:<ISO>`), or null. */
function pauseStateAtOf(record: SubscriptionRecord): string | null {
  let best: number | null = null;
  for (const key of record.processedEventKeys) {
    if (!key.startsWith(PAUSE_STATE_KEY)) continue;
    const at = Date.parse(key.slice(PAUSE_STATE_KEY.length));
    if (Number.isFinite(at) && (best === null || at > best)) best = at;
  }
  return best === null ? null : new Date(best).toISOString();
}

/**
 * Issue #251 (compliance condition 2): a pause made at the provider (the
 * Stripe Dashboard) takes the site down through the billing webhook, which
 * sends no email. That leaves the owner's pause notice owed. It cannot be an
 * `ops_audit` row (the webhook has no operator, and `operator_id` is required),
 * so it is read from what exists. The operator's pause from the console then
 * sends the approved notice through the follow-up path, with the reason and
 * resume choice the operator gives.
 *
 * Issue #255 item 3 (compliance lows on #252): two reads, newest signal first.
 *  1. The tenant is `paused`, its newest unpublish row is `paused` by
 *     `billing`, and no pause notice has gone out since.
 *  2. With `deps`: the plan is active, the webhook acted on a pause-state
 *     update (`pause_state_at`), the provider says it is paused, and no pause
 *     notice has gone out since. This covers a pause whose take-down answered
 *     `not_live` (nothing written) or `failed` (the site is still up).
 * Returns the PROVIDER's time of the pause (the `pause_state_at` event) when
 * it is known, which is what `{paused_on}` states; else when the site came
 * down. A console pause's own notice is written after the provider event, so
 * it always clears the owed state. Returns null when nothing is owed.
 */
export async function billingPauseOwedAt(
  ledger: LifecycleLedger,
  slug: string,
  store: PublishStore = publishStore(),
  deps?: PauseOwedDeps,
): Promise<string | null> {
  const record = deps ? await deps.loadRecord(slug) : null;
  const eventAt = record ? pauseStateAtOf(record) : null;
  const noticeSince = async (at: string) => {
    const since = await ledger.list({ actions: NOTICE_ACTIONS, target: slug, since: new Date(at) });
    return since.some((r) => r.detail?.kind === "pause" && r.detail?.notice === "sent");
  };
  if ((await store.state(slug)).status === "paused") {
    const down = await store.latestEvent(slug, "unpublish");
    if (down && down.result === "paused" && down.actor === "billing") {
      // The provider's time, when it is no later than the take-down it caused.
      const at = eventAt !== null && Date.parse(eventAt) <= Date.parse(down.at) ? eventAt : down.at;
      return (await noticeSince(at)) ? null : at;
    }
  }
  if (deps && record && eventAt !== null && record.state === "active") {
    if (await noticeSince(eventAt)) return null;
    if (await deps.stripePaused(slug, record)) return eventAt;
  }
  return null;
}

/** The notice code a Stripe-side pause's owed notice lists under. */
export const BILLING_PAUSE_OWED = "owed_stripe_pause";

export interface LifecycleAttention {
  readonly slug: string;
  readonly kind: "pause" | "cancel";
  readonly notice: string;
  readonly at: string;
}

/** Every tenant with a lifecycle notice still owed (L5, L6), oldest first. Null when the ledger cannot be read. */
export async function lifecycleNeedsAttention(
  ledger: LifecycleLedger | null = lifecycleLedger(),
  deps: { readonly slugs?: () => Promise<readonly string[]>; readonly publish?: PublishStore; readonly pauseOwed?: PauseOwedDeps } = {},
): Promise<LifecycleAttention[] | null> {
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
  // Issue #251: a Stripe-side pause whose notice is owed (`billingPauseOwedAt`).
  // A tenant already listed from the ledger keeps that row. A read that fails
  // is logged and skips that tenant; it never hides the ledger's rows.
  const listed = new Set(out.map((o) => o.slug));
  try {
    const store = deps.publish ?? publishStore();
    for (const slug of await (deps.slugs ?? (() => listSubscriptionSlugs()))()) {
      if (listed.has(slug)) continue;
      try {
        const at = await billingPauseOwedAt(ledger, slug, store, deps.pauseOwed ?? defaultPauseOwedDeps());
        if (at !== null) out.push({ slug, kind: "pause", notice: BILLING_PAUSE_OWED, at });
      } catch (err) {
        console.error(`[ops] stripe pause notice check failed for one tenant: ${thrownKind(err)}`);
      }
    }
  } catch (err) {
    console.error(`[ops] stripe pause notice check could not list tenants: ${thrownKind(err)}`);
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

// -------------------------------------------------------------------- deps

/** The pieces a lifecycle act touches, injectable so the tests drive the real handler. */
export interface CustomerWriteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** The lifecycle and its read (`inspect`) the env selects: Stripe, or the dev fake in files mode with no key. */
  readonly lifecycle: (env: Readonly<Record<string, string | undefined>>) => SubscriptionControls;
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
  readonly buildSignInMessage: typeof buildMagicLinkMessage;
  /** The ops_audit writer handed to `recordOpsAudit`; its default when absent. */
  readonly audit?: (entry: OpsAuditEntry) => Promise<void>;
  /** Takes a published site off its public address (ADR-0034). Absent, `unpublishTenant`. */
  readonly unpublish?: (slug: string, cause: UnpublishCause, actor: string) => Promise<UnpublishOutcome>;
  /**
   * The publish record: read for a Stripe-side pause's owed notice (issue #251)
   * and for a cancel at period end's site line (issue #804). Absent, `publishStore()`.
   */
  readonly publish?: PublishStore;
  /** The business's own zone for the owner's notice (ADR-0033). Absent, notices read Eastern. */
  readonly timeZone?: (slug: string) => Promise<string>;
}

export function defaultCustomerWriteDeps(): CustomerWriteDeps {
  const tenant = storeTenantFacts();
  return {
    env: process.env,
    now: () => new Date(),
    lifecycle: (env) => subscriptionLifecycleFromEnv(env, () => currentFakeBilling().subscriptions),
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
    buildSignInMessage: buildMagicLinkMessage,
    timeZone: ownerTimeZoneOf,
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

const listPath = (params: Record<string, string>) => `/ops/businesses/subscriptions?${new URLSearchParams(params).toString()}`;
const refusedPath = (slug: string, code: LifecycleRefusal, extra: Record<string, string> = {}) =>
  listPath({ life: "refused", code, slug, ...extra });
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
  /**
   * Issue #251: when a Stripe-side pause took the site down (the webhook's
   * `unpublish / paused / billing` row) and no pause notice has gone out since,
   * the time it came down. The operator's pause then sends the approved notice.
   */
  readonly billingPauseOwed: string | null;
  /** Issue #809: this act's row and notice were both lost, by its signed proof. A repeat then finishes it. */
  readonly unrecorded: LostNotice | null;
  /** What the provider said about the subscription at preflight. Null for a resend, which reads no billing. */
  readonly inspection: SubscriptionInspection | null;
  /** The business's own zone for the notice's dates (ADR-0033). Absent reads Eastern. */
  readonly timeZone?: string;
}

/**
 * Whether a signed proof still has something to finish (issue #809): it is for
 * this tenant, act and choices, the provider is still in the act's state, and
 * the ledger has no row for the act. A row counts when it is later than the act
 * or names its time, so a database clock behind ours cannot hide it.
 */
async function stillLost(
  lost: LostNotice,
  fields: Exclude<Fields, { action: "resend" }>,
  inspection: SubscriptionInspection,
  record: SubscriptionRecord,
  ledger: LifecycleLedger,
  slug: string,
): Promise<boolean> {
  if (lost.slug !== slug || lost.kind !== fields.action || lost.reason !== fields.reason) return false;
  if (fields.action === "cancel" ? lost.timing !== fields.timing : lost.resumesAt !== (fields.resumesAt?.toISOString() ?? null)) return false;
  const at = Date.parse(lost.at);
  const activated = activatedAt(record);
  if (at < activated) return false;
  const ended = inspection.status === "canceled" || inspection.status === "incomplete_expired";
  if (fields.action === "pause" ? !inspection.paused : fields.timing === "immediately" ? !ended : ended || !inspection.cancelScheduled) return false;
  const rows = await ledger.list({ actions: NOTICE_ACTIONS, target: slug, since: new Date(activated) });
  return !rows.some((r) => Date.parse(r.at) >= at || r.detail?.confirmedAt === lost.at);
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

const sameResume = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * What the provider's read refuses, for the act and choices asked (L4, L4a,
 * L6), mirroring the adapters' own order: a canceled or cancel-scheduled
 * subscription refuses before the no-change answer; a pause that repeats the
 * pause already in place (a held notice's follow-up) is the adapter's
 * `changed: false`, so open and draft invoices do not block it; pending
 * charges refuse a cancel at period end whenever they exist.
 */
export function inspectionRefusal(fields: Fields, inspection: SubscriptionInspection, held: NoticeRecordFacts | null, unrecorded = false): LifecycleRefusal | null {
  if (fields.action === "resend") return null;
  const ended = inspection.status === "canceled" || inspection.status === "incomplete_expired";
  if (fields.action === "pause") {
    if (ended) return "subscription_canceled";
    if (inspection.cancelScheduled) return "cancel_pending";
    if (inspection.paused && sameResume(inspection.resumesAt, fields.resumesAt)) return null;
    if (inspection.hasOpenInvoice) return "open_invoice";
    if (inspection.hasDraftInvoice) return "draft_invoice";
    return null;
  }
  if (fields.timing === "at_period_end" && ended) return "subscription_canceled";
  if (fields.reason === "payment_failed" && inspection.status !== "past_due" && !(held && held.reason === "payment_failed") && !unrecorded) {
    return "reason_unavailable";
  }
  if (fields.timing === "at_period_end" && inspection.hasPendingItems) return "pending_charges";
  return null;
}

/**
 * Everything checked before any billing write or send, each miss refused by
 * name with nothing written (L3). The local checks run first and call no
 * provider, including one composition of the notice from placeholder
 * confirmation facts, so a missing fact refuses before money moves; then the
 * provider's read (`inspect`), whose answer refuses by name
 * (`inspectionRefusal`).
 */
export async function lifecyclePreflight(
  fields: Fields,
  slug: string,
  deps: CustomerWriteDeps,
  controls: SubscriptionControls | null,
  lost: LostNotice | null = null,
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
    if ((await resendRetryAfter(ledger, slug, now)) !== null) return "rate_limited";
    return { record, to: record.ownerEmail, sender, ledger, businessName, tierName: null, replyTo: null, outstanding: null, billingPauseOwed: null, unrecorded: null, inspection: null };
  }

  if (record.state === "none" || record.state === "claimed" || !record.activeSessionId) return "no_subscription";
  if (!record.ownerEmail) return "no_recipient";
  const sender = deps.sender(deps.env);
  if (sender === null) return "no_email_sender";
  const replyTo = watchedReplyTo(deps.env);
  if (replyTo === null) return "no_reply_to";
  if (billingPreflight(deps.env) !== "ok") return "billing_not_live";
  if (fields.action === "pause" ? !deps.approvals.pause : !deps.approvals.cancel) return "notice_unapproved";
  // The provider's closed lists, which the form's lists are tested equal to.
  if (fields.action === "pause" ? !isOperatorPauseReason(fields.reason) : !isOperatorCancelReason(fields.reason)) return "reason_required";
  if (controls === null) return "billing_error";

  const outstanding = await outstandingNotice(ledger, slug);
  const held = outstanding ? noticeFactsOf(outstanding) : null;

  if (fields.action === "pause") {
    if (record.state === "canceled") return "subscription_canceled";
    // Our own record of an at-period-end cancel since the latest activation.
    // The provider's read below catches one scheduled anywhere else.
    const cancels = await ledger.list({ actions: [LIFECYCLE_AUDIT_ACTIONS.cancel], target: slug, since: new Date(activatedAt(record)) });
    if (cancels.some((r) => r.detail?.timing === "at_period_end")) return "cancel_pending";
    if (held && held.kind === "cancel") return "outstanding_notice";
  } else {
    if (held && (held.kind !== "cancel" || held.reason !== fields.reason || held.timing !== fields.timing)) return "outstanding_notice";
    if (fields.timing === "at_period_end" && record.state === "canceled") return "subscription_canceled";
  }

  const businessName = await deps.businessName(slug);
  const tierName = record.tier && isTierId(record.tier) ? tierById(record.tier).name : null;
  try {
    if (fields.action === "pause") {
      composePauseNotice({ businessName, tierName, reason: fields.reason, pausedAt: now, resumesAt: fields.resumesAt, test: true, now });
    } else {
      // A cancel at period end says whether the site is up, so a state that cannot be read refuses before any billing call.
      if (fields.timing === "at_period_end") await siteIsLive(slug, deps);
      composeCancelNotice({
        businessName,
        tierName,
        reason: fields.reason,
        timing: fields.timing,
        canceledAt: now,
        endsAt: now,
        site: fields.timing === "immediately" ? "offline" : "takedown_scheduled",
        exportSite: deps.exportSite(slug),
        exportProfile: deps.exportProfile(slug),
        test: true,
        now,
      });
    }
  } catch {
    return "notice_facts_missing";
  }

  // The provider's read. A failed read refuses by name; it never reads as
  // "nothing there".
  let inspection: SubscriptionInspection;
  try {
    inspection = await controls.inspect({ sessionId: record.activeSessionId });
  } catch (err) {
    return billingRefusal(err);
  }
  const unrecorded = lost !== null && outstanding === null && (await stillLost(lost, fields, inspection, record, ledger, slug)) ? lost : null;
  const refused = inspectionRefusal(fields, inspection, held, unrecorded !== null);
  if (refused !== null) return refused;
  // A failed read of the zone falls back to Eastern; it never stops a notice.
  const timeZone = deps.timeZone ? await deps.timeZone(slug).catch(() => undefined) : undefined;
  // Issue #251: a Stripe-side pause's notice still owed. A read that fails reads as none: it never blocks an act.
  const billingPauseOwed =
    fields.action === "pause" && outstanding === null
      ? await billingPauseOwedAt(ledger, slug, deps.publish ?? publishStore(), { loadRecord: async () => record, stripePaused: async () => inspection.paused }).catch(() => null)
      : null;
  return { record, to: record.ownerEmail, sender, ledger, businessName, tierName, replyTo, outstanding, billingPauseOwed, unrecorded, inspection, ...(timeZone ? { timeZone } : {}) };
}

/**
 * Whether the tenant's site is live right now: the test Overview uses
 * (`isLiveForOwner`), on a fresh read of the subscription and publish records.
 * A failed read throws; it never reads as live or as not live.
 */
async function siteIsLive(slug: string, deps: CustomerWriteDeps): Promise<boolean> {
  const [record, state] = await Promise.all([deps.loadRecord(slug), (deps.publish ?? publishStore()).state(slug)]);
  return isLiveForOwner(state, record);
}

type CancelSite = { readonly line: "offline" | "takedown_scheduled"; readonly record: SubscriptionCanceledByOperatorEmailData["site"] };

const SITE_OFFLINE: CancelSite = { line: "offline", record: { case: "offline_now" } };

/**
 * The approved `site_line` branch, and the email's record of it, for a cancel
 * (issue #804). The caller has already taken the site down for an immediate
 * cancel (and holds the notice when that failed), so `offline` is true when
 * this runs. A cancel at period end takes nothing down: a live site stays up
 * until `endsAt`, the provider's own end date, when the webhook that records
 * the end unpublishes it, and one that is not live is offline now. An end date
 * that is unreadable or not after `now` throws whatever the site's state: the
 * approved block says "Your plan ends on {date}", so the notice is refused as a
 * missing fact and stays owed.
 */
async function cancelSiteOf(slug: string, timing: SubscriptionCancelTiming, endsAt: Date, now: Date, deps: CustomerWriteDeps): Promise<CancelSite> {
  if (timing === "immediately") return SITE_OFFLINE;
  if (Number.isNaN(endsAt.getTime())) throw new Error("cancel end date unreadable");
  if (endsAt.getTime() <= now.getTime()) throw new Error("cancel end date not in the future");
  return (await siteIsLive(slug, deps)) ? { line: "takedown_scheduled", record: { case: "stays_up_until", until: endsAt } } : SITE_OFFLINE;
}

// -------------------------------------------------------- resend limit

/**
 * How long until one more sign-in link may go out, in milliseconds, or null
 * when one may go now. The quota counts only rows whose send went out: a
 * `send_failed` row (an SMTP refusal, a sender misconfigured) does not use
 * it, so a day of debugging cannot strand the account. Every row, failed or
 * not, counts toward the hard attempts ceiling. When limited, the wait is the
 * latest of the next free 2-minute slot and each 24-hour window dropping
 * under its limit, so the banner's "about N minutes" is when a send is allowed.
 */
export function resendRetryAfterMs(rows: readonly LedgerRow[], now: Date): number | null {
  const nowMs = now.getTime();
  const times = (rs: readonly LedgerRow[]) =>
    rs
      .map((r) => Date.parse(r.at))
      .filter((t) => Number.isFinite(t) && t > nowMs - DAY_MS)
      .sort((a, b) => a - b);
  const sent = times(rows.filter((r) => r.detail?.notice === "sent"));
  const attempts = times(rows);
  const waits: number[] = [];
  for (const [stamps, limit, windowMs] of [
    [sent, RESEND_PER_2_MIN, TWO_MINUTES_MS],
    [sent, RESEND_PER_24_H, DAY_MS],
    [attempts, RESEND_ATTEMPTS_PER_24_H, DAY_MS],
  ] as const) {
    const inWindow = stamps.filter((t) => t > nowMs - windowMs);
    // The window drops under its limit when its (count - limit)th oldest row ages out.
    if (inWindow.length >= limit) waits.push((inWindow[inWindow.length - limit] as number) + windowMs - nowMs);
  }
  return waits.length === 0 ? null : Math.max(1, ...waits);
}

/** The ledger read behind `resendRetryAfterMs`. */
async function resendRetryAfter(ledger: LifecycleLedger, slug: string, now: Date): Promise<number | null> {
  const recent = await ledger.list({ actions: [LIFECYCLE_AUDIT_ACTIONS.resend], target: slug, since: new Date(now.getTime() - DAY_MS) });
  return resendRetryAfterMs(recent, now);
}

/** The wait for a refusal's text, read again after a `rate_limited` preflight. Null when the read fails or nothing waits. */
async function resendLimitWait(deps: CustomerWriteDeps, slug: string): Promise<number | null> {
  const ledger = deps.ledger();
  if (ledger === null) return null;
  try {
    return await resendRetryAfter(ledger, slug, deps.now());
  } catch {
    return null;
  }
}

/** Whole minutes, rounded up, for the refusal's "about N minutes". */
const retryMinutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

// ------------------------------------------------------------ confirm view

/** What the confirm page shows before the operator types anything. No address, no link. */
export interface LifecycleConfirmView {
  readonly state: SubscriptionRecord["state"];
  readonly tierName: string | null;
  /**
   * The provider's status is `past_due`, read at preflight: what makes the
   * `payment_failed` reason offerable. False when the preflight refused before
   * the read, or the read failed (the refusal says which).
   */
  readonly pastDue: boolean;
  /** A notice still owed for this tenant: a repeat must carry its reason and timing. */
  readonly held: { readonly kind: "pause" | "cancel"; readonly reason: string; readonly timing: SubscriptionCancelTiming | null; readonly notice: string } | null;
  /** Issue #809: a signed proof of this act whose notice and row were lost, still unfinished. Its choices are fixed. */
  readonly unrecorded: LostNotice | null;
  /**
   * The preflight as it stands for the act's most permissive choices (for a
   * cancel, a held act's own choices when one is owed). A refusal here refuses
   * on submit too; a choice-dependent refusal (`pending_charges` for a cancel
   * at period end, `reason_unavailable`) can still arrive on submit.
   */
  readonly preflight: LifecycleRefusal | null;
  /** With a `rate_limited` preflight: whole minutes until a sign-in link may go out. */
  readonly retryMinutes?: number;
}

/** A proof's own choices as the form's, or null when they are not on the closed lists. */
function lostFields(lost: LostNotice): Exclude<Fields, { action: "resend" }> | null {
  if (lost.kind === "pause") return isPauseReason(lost.reason) ? { action: "pause", reason: lost.reason, resumesAt: lost.resumesAt ? new Date(lost.resumesAt) : null } : null;
  return isCancelReason(lost.reason) && lost.timing !== null ? { action: "cancel", reason: lost.reason, timing: lost.timing } : null;
}

export async function lifecycleConfirmView(
  action: CustomerWriteAction,
  slug: string,
  deps: CustomerWriteDeps = defaultCustomerWriteDeps(),
  presented: unknown = null,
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
  const proof = readLostNotice(presented, deps.now());
  const lost = proof !== null && proof.kind === action ? lostFields(proof) : null;
  const fields: Fields =
    action === "resend"
      ? { action }
      : held === null && lost !== null
        ? lost
      : action === "pause"
        ? { action, reason: "customer_request", resumesAt: null }
        : held && held.kind === "cancel" && isCancelReason(held.reason) && held.timing
          ? { action, reason: held.reason, timing: held.timing }
          : { action, reason: "customer_request", timing: "immediately" };
  let preflight: LifecycleRefusal | null;
  let pastDue = false;
  let unrecorded: LifecycleConfirmView["unrecorded"] = null;
  try {
    const controls = fields.action === "resend" ? null : deps.lifecycle(deps.env);
    const pre = await lifecyclePreflight(fields, slug, deps, controls, proof);
    preflight = typeof pre === "string" ? pre : null;
    pastDue = typeof pre !== "string" && pre.inspection?.status === "past_due";
    // A Stripe-side pause's owed notice is already listed and sent by a plain repeat.
    if (typeof pre !== "string" && pre.unrecorded !== null && pre.billingPauseOwed === null) unrecorded = pre.unrecorded;
  } catch {
    preflight = "billing_error";
  }
  const wait = preflight === "rate_limited" ? await resendLimitWait(deps, slug) : null;
  return { state: record.state, tierName, pastDue, held, unrecorded, preflight, ...(wait !== null ? { retryMinutes: retryMinutes(wait) } : {}) };
}

// ----------------------------------------------------------------- notices

/**
 * The one unpaid bill an ended plan leaves, for the immediate notice. Null
 * when nothing is unpaid. A failed read, or bills one amount cannot state,
 * throws: the notice is not sent and stays owed (`notice_facts_missing`), and
 * the operator's repeat reads again.
 */
async function separateBillOf(ok: PreflightOk, deps: CustomerWriteDeps): Promise<string | null> {
  const sessionId = ok.record.activeSessionId;
  if (!sessionId) throw new Error("cancel notice has no billing session");
  const bill = await deps.lifecycle(deps.env).waitingBill({ sessionId });
  if (bill.kind === "none") return null;
  if (bill.kind !== "separate") throw new Error("cancel notice bill unclear");
  return billAmount(bill.amountCents);
}

async function composeFor(facts: NoticeRecordFacts, ok: PreflightOk, slug: string, deps: CustomerWriteDeps): Promise<EmailMessage> {
  const now = deps.now();
  const test = facts.billing === "test";
  const confirmedAt = new Date(facts.confirmedAt);
  if (facts.kind === "pause") {
    const reason = facts.reason;
    if (!isPauseReason(reason) || !isOperatorPauseReason(reason)) throw new Error("pause reason outside the closed list");
    const resumesAt = facts.resumesAt ? new Date(facts.resumesAt) : null;
    const copy: ComposedNotice = composePauseNotice({
      businessName: ok.businessName,
      tierName: ok.tierName,
      reason,
      pausedAt: confirmedAt,
      resumesAt,
      test,
      now,
      ...(ok.timeZone ? { timeZone: ok.timeZone } : {}),
    });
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
        site: "offline_while_paused",
        subject: copy.subject,
        text: copy.text,
        test,
      },
    };
  }
  const reason = facts.reason;
  const timing = facts.timing;
  if (!isCancelReason(reason) || !isOperatorCancelReason(reason) || timing === undefined || !facts.effectiveAt) {
    throw new Error("cancel notice facts incomplete");
  }
  const endsAt = new Date(facts.effectiveAt);
  const canceledAt = timing === "immediately" ? endsAt : confirmedAt;
  const separateBill = timing === "immediately" ? await separateBillOf(ok, deps) : null;
  const site = await cancelSiteOf(slug, timing, endsAt, now, deps);
  const copy = composeCancelNotice({
    businessName: ok.businessName,
    tierName: ok.tierName,
    reason,
    timing,
    canceledAt,
    endsAt,
    site: site.line,
    separateBill,
    exportSite: deps.exportSite(slug),
    exportProfile: deps.exportProfile(slug),
    test,
    now,
    ...(ok.timeZone ? { timeZone: ok.timeZone } : {}),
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
      site: site.record,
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
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(slug, "transactional_email");
  let message: EmailMessage;
  try {
    message = await composeFor(facts, ok, slug, deps);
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

  // Issue #809: the signed proof from the banner's link, used only with the operator's tick.
  const proof = body.get("lost") ?? "";
  const lost = body.get("owed") === "1" ? readLostNotice(proof, deps.now()) : null;
  const keepProof: Record<string, string> = proof ? { lost: proof } : {};

  // L1. Pause and cancel need the typed slug, resend a plain confirm. A
  // mismatch bounces to the confirm page before any read or provider call.
  if (action === "resend" ? body.get("confirm") !== "1" : body.get("typedSlug") !== slug) {
    return seeOther(req, confirmPath(action, slug, action === "resend" ? {} : { refused: "typed_slug", ...keepProof }));
  }

  const now = deps.now();
  const fields = parseLifecycleFields(action, body, now);
  if (typeof fields === "string") return seeOther(req, confirmPath(action, slug, { refused: fields, ...keepProof }));

  const controls = fields.action === "resend" ? null : deps.lifecycle(deps.env);
  const pre = await lifecyclePreflight(fields, slug, deps, controls, lost);
  if (typeof pre === "string") {
    if (pre === "rate_limited") {
      // Issue #103: the banner says when to try again. A failed second read only drops the number.
      const wait = await resendLimitWait(deps, slug);
      if (wait !== null) return seeOther(req, refusedPath(slug, pre, { retry: String(retryMinutes(wait)) }));
    }
    return seeOther(req, refusedPath(slug, pre));
  }

  const operatorId = gate.operator.id;
  const audit = (action: string, detail: Record<string, unknown>) =>
    recordOpsAudit({ operatorId, action, target: slug, detail }, deps.audit);

  if (fields.action === "resend") return resend(req, slug, pre, deps, audit);

  const lifecycle = controls as SubscriptionControls;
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
    // ADR-0034: a paused plan's site leaves its public address. Run on every
    // landed pause, a repeat included, so a write that failed once is retried.
    const down = await (deps.unpublish ?? unpublishTenant)(slug, "paused", `ops:${operatorId}`);
    if (!result.changed && pre.unrecorded !== null && pre.billingPauseOwed === null) {
      return finishUnrecorded(req, slug, pre, deps, audit, { ...facts, confirmedAt: pre.unrecorded.at }, down);
    }
    if (!result.changed) return followUp(req, slug, pre, deps, audit, "pause", undefined, { fields, down });
    // Issue #251 (compliance condition 3): the notice says the public site is
    // offline. If the take-down failed that is not true, so the notice is held
    // (the held_invoices_not_voided pattern): the row lists under needs
    // attention, and the operator's repeat pause retries the take-down and
    // sends the notice once the site is down.
    if (down === "failed") {
      const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.pause, { ...facts, notice: "held_unpublish_failed", unpublish: "failed" });
      return seeOther(req, actPath("paused", "held_unpublish_failed", slug, audited, facts));
    }
    const sent = await sendNotice(facts, pre, slug, deps);
    const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.pause, { ...facts, ...sent, ...unpublishDetail(down) });
    return seeOther(req, actPath("paused", sent.notice, slug, audited, facts));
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
      const facts: NoticeRecordFacts = {
        kind: "cancel",
        reason: fields.reason,
        timing: fields.timing,
        confirmedAt,
        effectiveAt: confirmedAt,
        billing: pre.record.activeSessionId?.startsWith("cs_live_") ? "live" : "test",
      };
      const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.cancel, { ...facts, notice: "held_invoices_not_voided" });
      return seeOther(req, withAuditFlag(listPath({ life: "held", slug, ...(audited ? {} : lostParam(slug, facts)) }), audited));
    }
    return seeOther(req, refusedPath(slug, billingRefusal(err)));
  }
  // ADR-0034: an immediate cancel takes the site off its public address now.
  // A cancel at period end leaves it up until the plan ends; the webhook that
  // records the end unpublishes then (`handleBillingEvent`).
  const down = result.timing === "immediately" ? await (deps.unpublish ?? unpublishTenant)(slug, "canceled", `ops:${operatorId}`) : "not_live";
  const facts: NoticeRecordFacts = {
    kind: "cancel",
    reason: fields.reason,
    timing: result.timing,
    confirmedAt: deps.now().toISOString(),
    // An end date the provider gave unreadable is left off, so the notice is refused as a missing fact, never guessed.
    ...(isReadableDate(result.effectiveAt) ? { effectiveAt: result.effectiveAt.toISOString() } : {}),
    billing: result.test ? "test" : "live",
  };
  if (!result.changed && pre.unrecorded !== null) return finishUnrecorded(req, slug, pre, deps, audit, { ...facts, confirmedAt: pre.unrecorded.at }, down);
  if (!result.changed) return followUp(req, slug, pre, deps, audit, "cancel", result.effectiveAt, undefined, down);
  // Issue #804: the immediate notice says "Your site is offline now." If the
  // take-down failed the site may still be served, so that is not true: the
  // notice is held (as for a pause) and the operator's repeat retries the
  // take-down and sends it once the site is down.
  if (down === "failed") {
    const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.cancel, { ...facts, voidedInvoices: result.voidedInvoices, notice: "held_unpublish_failed", unpublish: "failed" });
    return seeOther(req, actPath("canceled", "held_unpublish_failed", slug, audited, facts));
  }
  const sent = await sendNotice(facts, pre, slug, deps);
  const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.cancel, { ...facts, voidedInvoices: result.voidedInvoices, ...sent, ...unpublishDetail(down) });
  return seeOther(req, actPath("canceled", sent.notice, slug, audited, facts));
}

/** The signed proof for a redirect whose act lost both its notice and its row (issue #809). */
function lostParam(slug: string, facts: NoticeRecordFacts): Record<string, string> {
  const lost = signLostNotice({ kind: facts.kind, slug, reason: facts.reason, timing: facts.timing ?? null, resumesAt: facts.resumesAt ?? null, at: facts.confirmedAt });
  return lost === null ? {} : { lost };
}

/** A landed act's redirect. An unsent notice whose row did not save carries its proof, so it can be retried (issue #809). */
function actPath(life: "paused" | "canceled", notice: NoticeOutcome, slug: string, audited: boolean, facts: NoticeRecordFacts): string {
  return withAuditFlag(listPath({ life, notice, slug, ...(audited || notice === "sent" ? {} : lostParam(slug, facts)) }), audited);
}

function isReadableDate(value: Date | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

/** The audit row's unpublish field: present only when a live site came down, or the write to take it down failed. */
function unpublishDetail(outcome: UnpublishOutcome): { unpublish?: UnpublishOutcome } {
  return outcome === "not_live" ? {} : { unpublish: outcome };
}

/**
 * A repeat of an act the provider answers `changed: false`. With a notice held
 * or failed for this tenant and act, the repeat is what finishes it (L5, L6):
 * compose from the stored facts (and, for a held cancel, the provider's clean
 * answer), send, and record the send as its own row. With nothing owed, it
 * writes nothing and sends nothing (L2). An act whose row was lost is finished
 * by `finishUnrecorded` (issue #809).
 */
async function followUp(
  req: NextRequest,
  slug: string,
  pre: PreflightOk,
  deps: CustomerWriteDeps,
  audit: (action: string, detail: Record<string, unknown>) => Promise<boolean>,
  kind: "pause" | "cancel",
  effectiveAt?: Date,
  pause?: { readonly fields: Extract<Fields, { action: "pause" }>; readonly down: UnpublishOutcome },
  /** An immediate cancel's take-down, run just before this repeat (issue #804). */
  cancelDown?: UnpublishOutcome,
): Promise<Response> {
  const held = pre.outstanding ? noticeFactsOf(pre.outstanding) : null;
  let facts: NoticeRecordFacts;
  let stripePause = false;
  if (held !== null && held.kind === kind) {
    facts = held.kind === "cancel" && held.timing === "immediately" && isReadableDate(effectiveAt) ? { ...held, effectiveAt: effectiveAt.toISOString() } : held;
  } else if (held === null && kind === "pause" && pause && pre.billingPauseOwed !== null) {
    // Issue #251: the owed notice of a Stripe-side pause, with the operator's
    // own reason and resume choice (the provider just confirmed they match).
    facts = {
      kind: "pause",
      reason: pause.fields.reason,
      resumesAt: pause.fields.resumesAt ? pause.fields.resumesAt.toISOString() : null,
      confirmedAt: pre.billingPauseOwed,
      billing: pre.inspection?.test === false ? "live" : "test",
    };
    stripePause = true;
  } else {
    return seeOther(req, listPath({ life: "unchanged", slug }));
  }
  // Issue #251: the pause notice says the public site is offline; while the take-down fails it stays held.
  if (kind === "pause" && pause?.down === "failed") return seeOther(req, listPath({ life: "paused", notice: "held_unpublish_failed", slug }));
  // Issue #804: the same for an immediate cancel's "offline now" line, on a repeat as on the first act.
  if (kind === "cancel" && facts.timing === "immediately" && cancelDown === "failed") {
    return seeOther(req, listPath({ life: "canceled", notice: "held_unpublish_failed", slug }));
  }
  const sent = await sendNotice(facts, pre, slug, deps);
  const audited = await audit(LIFECYCLE_AUDIT_ACTIONS.notice, { ...facts, followUp: true, ...(stripePause ? { source: "stripe_pause" } : {}), ...sent });
  return seeOther(req, withAuditFlag(listPath({ life: "notice_sent", notice: sent.notice, slug }), audited));
}

/**
 * Issue #809: finish an act whose row never saved, by its signed proof. The
 * take-down has just been retried. This writes the act's own missing row
 * (`subscription.pause` or `subscription.cancel`, marked `recovered`), so the
 * notice is listed from now on if it still cannot send. If that row is lost
 * too, the redirect says so again and signs a proof with the act's first time.
 */
async function finishUnrecorded(
  req: NextRequest,
  slug: string,
  pre: PreflightOk,
  deps: CustomerWriteDeps,
  audit: (action: string, detail: Record<string, unknown>) => Promise<boolean>,
  facts: NoticeRecordFacts,
  down: UnpublishOutcome,
): Promise<Response> {
  const life = facts.kind === "pause" ? "paused" : "canceled";
  const write = (outcome: Record<string, unknown>) => audit(LIFECYCLE_AUDIT_ACTIONS[facts.kind], { ...facts, recovered: true, ...outcome, ...unpublishDetail(down) });
  // Both notices that follow a take-down say the site is offline; while it fails, the notice is held.
  if (down === "failed") return seeOther(req, actPath(life, "held_unpublish_failed", slug, await write({ notice: "held_unpublish_failed" }), facts));
  const sent = await sendNotice(facts, pre, slug, deps);
  const audited = await write(sent);
  if (sent.notice === "sent") return seeOther(req, withAuditFlag(listPath({ life: "notice_sent", notice: "sent", slug }), audited));
  return seeOther(req, actPath(life, sent.notice, slug, audited, facts));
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
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(slug, "transactional_email");
  try {
    await pre.sender.send(message);
  } catch (err) {
    // The attempt is recorded. Only a send that went out counts against the
    // quota (issue #103); every attempt counts toward the 30-a-day ceiling.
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
  if (err.code === "draft_invoice") return "draft_invoice";
  if (err.code === "cancel_pending") return "cancel_pending";
  if (err.code === "pending_charges") return "pending_charges";
  if (err.code === "subscription_canceled") return "subscription_canceled";
  if (err.code === "no_subscription") return "no_subscription_at_provider";
  if (err.kind === "live_disabled" || err.kind === "not_configured") return "billing_not_live";
  return "billing_error";
}
