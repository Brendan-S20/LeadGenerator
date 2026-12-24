import type { BillingEvent, InvoicePaidEvent } from "@/lib/providers/billing";
import { tierById } from "@/lib/providers/billing";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { publishSite, unpublishTenant, type PublishOutcome } from "@/app/_lib/publish/publish";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import { disconnectOnCancel } from "@/app/_lib/gbp/cancel";
import { takedownStore } from "@/app/_lib/takedown/store";
import { assertTransition, IllegalTransitionError } from "./state";
import {
  addOneMonthClamped,
  anchorDayFrom,
  appendProcessedEventKey,
  defaultStoreRoot,
  loadSubscription,
  saveSubscription,
  SubscriptionConflictError,
  type StoreRoot,
  type SubscriptionRecord,
} from "./store";
import { planChangeRecorder, type RecordPlanChange } from "./plan-record";
import { recordTermsAcceptance, TERMS_VERSION } from "./terms-acceptance";

/**
 * The subscription's own webhook handler. Registered with
 * `providers().billing!.onEvent` (see `bootstrap.ts`), which is what both a
 * real Stripe webhook route and the fake checkout page's approve button end
 * up calling into, through the provider, never directly.
 *
 * Idempotent on replayed events. `BillingEvent` carries no event id (the
 * fake settles synchronously and Stripe's own webhook id is not modeled in
 * `src/lib/providers/billing/events.ts`), so the idempotency key is derived
 * from the event's own content: `${type}:${sessionId}:${occurredAt}`. Two
 * deliveries of the literal same event (a retried webhook, a replayed curl)
 * carry the same `occurredAt` and dedupe; a genuinely new event for the same
 * session (a second, later payment failure) carries a new `occurredAt` and is
 * not deduped, which is correct. A paid invoice is keyed by its own invoice
 * id instead, so a replay never writes a second receipt row.
 *
 * An event from the signed Stripe route carries Stripe's event id
 * (`providerEventId`) and is keyed by it, `stripe_event:<evt id>`: a replay
 * is a no-op, and two distinct events never collide. A paid invoice keeps its
 * invoice key and records the event id beside it. A cancel the customer made
 * from the account page is applied there first; Stripe's later
 * `customer.subscription.deleted` then meets a canceled record, which the
 * route answers 200 without a change.
 */

/**
 * An event whose mode is not the record's: a test event for a live record,
 * or a live event for a test record. Refused before anything is written
 * (docs/03 INV-28 status, the sprint hh security finding): once a record's
 * `live` flag is set, only events of that same mode move it, so a forged or
 * misrouted event of the other mode can change neither the state nor the
 * flag. A record whose flag is null takes its first flag from its first event.
 */
export class BillingModeMismatchError extends Error {
  constructor(
    readonly recordLive: boolean,
    readonly eventLive: boolean,
  ) {
    super(`Billing event refused: a ${eventLive ? "live" : "test"} event for a ${recordLive ? "live" : "test"} subscription record. Nothing was written.`);
    this.name = "BillingModeMismatchError";
  }
}

/**
 * An event for a subscription other than the one the record holds, refused
 * before anything is written (product review on PR #28, blocker 1). While a
 * plan is active or past due, only events for its own checkout session
 * (`activeSessionId`) move it:
 *   duplicate_checkout          a second completed checkout. The first plan
 *                               stands. Ops refunds and cancels the second in
 *                               Stripe (docs/12-go-live.md, 5a).
 *   foreign_subscription_event  a cancel, a failed charge or a paid invoice
 *                               for another subscription, such as that
 *                               duplicate. Canceling it in Stripe leaves the
 *                               real plan as it was.
 * The route logs either for ops and answers 200: a retry cannot change it.
 * A claimed or canceled record has no plan to protect, so its events take the
 * state machine's usual path.
 */
export class ForeignSubscriptionEventError extends Error {
  constructor(
    readonly reason: "duplicate_checkout" | "foreign_subscription_event",
    readonly recordSessionId: string | null,
    readonly eventSessionId: string,
  ) {
    super(`Billing event refused: ${reason}, an event for a subscription that is not this record's active one. Nothing was written.`);
    this.name = "ForeignSubscriptionEventError";
  }
}

/**
 * The time of the last `subscription.updated` applied to the tier, kept in the
 * grow-only processed-key ledger as `tier_applied_at:<ISO time>` so no column
 * or migration is needed. 0 when none was ever applied.
 */
const TIER_APPLIED_AT = "tier_applied_at:";

function lastTierAppliedAt(record: SubscriptionRecord): number {
  let last = 0;
  for (const key of record.processedEventKeys) {
    if (!key.startsWith(TIER_APPLIED_AT)) continue;
    const at = Date.parse(key.slice(TIER_APPLIED_AT.length));
    if (Number.isFinite(at) && at > last) last = at;
  }
  return last;
}

/**
 * Issue #251: the time of the last `subscription.updated` whose pause state
 * was acted on, kept in the processed-key ledger as `pause_state_at:<ISO>` the
 * same way as the tier, so no column or migration is needed. Stripe does not
 * deliver in order: an update older than this moves no site, so a late pause
 * cannot take down a site a newer resume already brought back.
 */
const PAUSE_STATE_AT = "pause_state_at:";

function lastPauseStateAt(record: SubscriptionRecord): number {
  let last = 0;
  for (const key of record.processedEventKeys) {
    if (!key.startsWith(PAUSE_STATE_AT)) continue;
    const at = Date.parse(key.slice(PAUSE_STATE_AT.length));
    if (Number.isFinite(at) && at > last) last = at;
  }
  return last;
}

/**
 * Issue #298: the steps that follow a saved event (a cancel's unpublish and
 * Business Profile disconnect, a pause's or resume's site change) are recorded
 * as pending in the SAME write as the event, and as done once they have run.
 * A process that dies between the two, or cannot learn that its save landed,
 * leaves pending without done, and the provider's redelivery finishes them
 * from the record as it is now. An event stored before this existed has no
 * pending entry and never runs again. Both kinds of entry live in the
 * grow-only processed-key ledger, so no migration is needed.
 */
type StepKind = "cancel" | "pause" | "resume";
const STEPS_PENDING = "steps_pending:";
const STEPS_DONE = "steps_done:";
const pendingEntry = (kind: StepKind, key: string): string => `${STEPS_PENDING}${kind}:${key}`;
const doneEntry = (key: string): string => `${STEPS_DONE}${key}`;

function stepsFor(event: BillingEvent, pauseState: boolean | null): StepKind | null {
  if (event.type === "subscription.canceled") return "cancel";
  if (pauseState === null) return null;
  return pauseState ? "pause" : "resume";
}

/**
 * The pending steps that the stored record still calls for, or null when there
 * is nothing to run. An old event never undoes a newer one: a cancel runs only
 * while the record is still that subscription's cancel, and a pause or resume
 * only while it is the newest pause decision in the ledger and the plan is
 * still running. `superseded` means pending, and no longer wanted.
 */
function unfinishedSteps(event: BillingEvent, record: SubscriptionRecord, key: string): StepKind | "superseded" | null {
  if (record.processedEventKeys.includes(doneEntry(key))) return null;
  const kind = (["cancel", "pause", "resume"] as const).find((k) => record.processedEventKeys.includes(pendingEntry(k, key)));
  if (kind === undefined) return null;
  if (record.activeSessionId !== event.sessionId) return "superseded";
  if (kind === "cancel") return record.state === "canceled" ? kind : "superseded";
  // Ledger order is the order the decisions were applied in.
  const newest = record.processedEventKeys.filter((k) => k.startsWith(`${STEPS_PENDING}pause:`) || k.startsWith(`${STEPS_PENDING}resume:`)).at(-1);
  return protectsPlan(record) && newest === pendingEntry(kind, key) ? kind : "superseded";
}

/**
 * Issue #62: the plan row is written only after the event is saved, so a
 * refused or conflicting checkout leaves none. The save records it as pending
 * (the same way as the steps above); a failed write throws, and the
 * redelivery writes it from the event's own tier and time.
 */
const PLAN_PENDING = "plan_pending:";
const PLAN_DONE = "plan_done:";

/** What the handler may do to the published site. Each is defaulted; tests pass their own. */
export interface BillingPublishDeps {
  readonly unpublish?: typeof unpublishTenant;
  readonly disconnectGbp?: typeof disconnectOnCancel;
  /** Issue #251: the one publish step, for a resume. Absent, `publishSite`. */
  readonly republish?: (slug: string, actor: string) => Promise<PublishOutcome>;
  /** Issue #251: read to decide whether a resume has a site to bring back. Absent, `publishStore()`. */
  readonly store?: PublishStore;
  /** Issue #251: how many take-down requests for this slug are still open. Absent, read from `takedownStore()`. */
  readonly openTakedowns?: (slug: string) => Promise<number>;
  /** Issue #62: the plan record. Absent, `planChangeRecorder()`, which is null while off. */
  readonly recordPlanChange?: RecordPlanChange | null;
}

/** Open take-down requests for one slug: a count, read per tenant (never the ops queue), with no requester detail. */
function openTakedownCount(slug: string): Promise<number> {
  return takedownStore().openCountForTenant(slug);
}

/** True while the record holds a plan that another subscription's events must not move. */
function protectsPlan(record: SubscriptionRecord): boolean {
  return record.state === "active" || record.state === "past_due";
}

export interface HandleBillingEventResult {
  /** false when the event's key had already been processed: a no-op, not an error. */
  applied: boolean;
  record: SubscriptionRecord;
}

/** Stripe's webhook event id (`evt_...`). */
const PROVIDER_EVENT_ID = /^evt_[A-Za-z0-9_]{1,200}$/;

function eventKey(event: BillingEvent): string {
  if (event.type === "invoice.paid") return `invoice.paid:${event.invoiceId}`;
  // A webhook event is keyed by Stripe's own id: two different events can
  // share a type, a session and a second, and must not dedupe each other.
  if (typeof event.providerEventId === "string" && PROVIDER_EVENT_ID.test(event.providerEventId)) return `stripe_event:${event.providerEventId}`;
  // Issue #62: two plan changes in the same second are two events, told apart by the tier they move to.
  if (event.type === "subscription.updated") return `${event.type}:${event.sessionId}:${event.tier}:${event.occurredAt.toISOString()}`;
  return `${event.type}:${event.sessionId}:${event.occurredAt.toISOString()}`;
}

/** A paid invoice from the webhook also records its event id, so a replay is a no-op by id as well as by invoice. */
function providerEventKey(event: BillingEvent): string | null {
  if (event.type !== "invoice.paid") return null;
  return typeof event.providerEventId === "string" && PROVIDER_EVENT_ID.test(event.providerEventId) ? `stripe_event:${event.providerEventId}` : null;
}

/**
 * Issue #298: how many times one event is evaluated against a fresh record
 * when another writer changed it first. Past this the conflict is thrown, the
 * route answers non-2xx, and the provider redelivers the event.
 */
const MAX_EVENT_ATTEMPTS = 5;

export async function handleBillingEvent(
  event: BillingEvent,
  root: StoreRoot = defaultStoreRoot(),
  publish: BillingPublishDeps = {},
): Promise<HandleBillingEventResult> {
  // SG1: no billing event moves a made-up sample, before its record is read.
  refuseSampleTenant(event.tenantSlug, "billing");
  // Issue #298: load, decide, and save only if the record is still the one
  // decided from. On a conflict everything is decided again from a fresh read
  // (dedupe, mode, foreign-session and transition guards included), so an
  // event never lands on a stale copy and an illegal transition after the
  // reload throws instead of being marked done. Nothing below the save (the
  // unpublish, the GBP disconnect, the pause) runs until the save is known to
  // be stored.
  const recordPlan = publish.recordPlanChange === undefined ? planChangeRecorder() : publish.recordPlanChange;
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await evaluateAndSave(event, root, recordPlan !== null);
    if (outcome.kind === "noop") {
      // Only a delivery that found the event already stored on its FIRST read
      // finishes steps. One that lost a race to it just now leaves them to the
      // writer that is running them.
      if (attempt === 1) await finishSteps(event, outcome.record, root, publish);
      // Writing the plan row twice adds nothing, so a lost race writes it too.
      await writePendingPlan(event, outcome.record, root, recordPlan);
      return { applied: false, record: outcome.record };
    }
    if (outcome.kind === "saved") {
      if (outcome.steps !== null) await runStepsAndMarkDone(event, outcome.steps, root, publish);
      // After the steps: a failed plan write must not hold back a pause or resume.
      await writePendingPlan(event, outcome.record, root, recordPlan);
      return { applied: true, record: outcome.record };
    }
    if (attempt >= MAX_EVENT_ATTEMPTS) throw outcome.error;
  }
}

/** A redelivery of a stored event: runs what was recorded as pending and never as done. */
async function finishSteps(event: BillingEvent, record: SubscriptionRecord, root: StoreRoot, publish: BillingPublishDeps): Promise<void> {
  const key = eventKey(event);
  const unfinished = unfinishedSteps(event, record, key);
  if (unfinished === null) return;
  console.warn(JSON.stringify({ event: "billing.steps_finished_on_redelivery", slug: event.tenantSlug, steps: unfinished }));
  await runStepsAndMarkDone(event, unfinished, root, publish);
}

async function runStepsAndMarkDone(event: BillingEvent, steps: StepKind | "superseded", root: StoreRoot, publish: BillingPublishDeps): Promise<void> {
  if (steps !== "superseded") await runSideEffects(event.tenantSlug, steps, publish);
  try {
    await appendProcessedEventKey(event.tenantSlug, doneEntry(eventKey(event)), root);
  } catch (err) {
    // The steps ran. Left pending, a later redelivery of this event that
    // still finds them wanted runs them a second time.
    console.error(JSON.stringify({ event: "billing.steps_done_unrecorded", slug: event.tenantSlug, error: err instanceof Error ? err.name : "unknown" }));
  }
}

/** Writes a saved event's pending plan row. Throws when the write fails, so the provider redelivers. */
async function writePendingPlan(event: BillingEvent, record: SubscriptionRecord, root: StoreRoot, recordPlan: RecordPlanChange | null): Promise<void> {
  if (recordPlan === null || (event.type !== "checkout.completed" && event.type !== "subscription.updated")) return;
  const key = eventKey(event);
  if (!record.processedEventKeys.includes(`${PLAN_PENDING}${key}`) || record.processedEventKeys.includes(`${PLAN_DONE}${key}`)) return;
  await recordPlan(event.tenantSlug, { tier: event.tier, at: event.occurredAt });
  try {
    await appendProcessedEventKey(event.tenantSlug, `${PLAN_DONE}${key}`, root);
  } catch (err) {
    // The row is stored; writing it again on a redelivery adds nothing.
    console.error(JSON.stringify({ event: "billing.plan_done_unrecorded", slug: event.tenantSlug, error: err instanceof Error ? err.name : "unknown" }));
  }
}

type EvaluateOutcome =
  | { kind: "noop"; record: SubscriptionRecord }
  | { kind: "saved"; record: SubscriptionRecord; steps: StepKind | null }
  | { kind: "conflict"; error: SubscriptionConflictError };

async function evaluateAndSave(event: BillingEvent, root: StoreRoot, planWanted: boolean): Promise<EvaluateOutcome> {
  const record = await loadSubscription(event.tenantSlug, root);
  const key = eventKey(event);
  const byId = providerEventKey(event);

  if (record.processedEventKeys.includes(key) || (byId !== null && record.processedEventKeys.includes(byId))) {
    return { kind: "noop", record };
  }
  const eventLive = !event.test;
  if (record.live !== null && record.live !== eventLive) throw new BillingModeMismatchError(record.live, eventLive);
  if (protectsPlan(record) && event.sessionId !== record.activeSessionId) {
    throw new ForeignSubscriptionEventError(event.type === "checkout.completed" ? "duplicate_checkout" : "foreign_subscription_event", record.activeSessionId, event.sessionId);
  }

  // Issue #251: whether this update says where a paused plan's site stands.
  // Only a running plan's own update, never one older than the last applied.
  let pauseState: boolean | null = null;

  switch (event.type) {
    case "checkout.completed": {
      // A plan already running on this same session is not bought twice
      // (past_due to active is legal, but only through a paid invoice).
      if (protectsPlan(record)) throw new IllegalTransitionError(record.state, "active");
      assertTransition(record.state, "active");
      // Issue #55: the buyer's Terms acceptance, stored before the record is
      // saved. A failed write throws, nothing is saved, and Stripe retries the
      // event; a retry writes the same session's row once.
      if (event.termsOfService === "accepted") {
        await recordTermsAcceptance(
          event.tenantSlug,
          { sessionId: event.sessionId, termsOfService: "accepted", acceptedAt: event.occurredAt, termsVersion: TERMS_VERSION, live: eventLive },
          root,
        );
      }
      applyCheckoutCompleted(record, event);
      break;
    }
    case "subscription.canceled": {
      assertTransition(record.state, "canceled");
      record.state = "canceled";
      record.canceledAt = event.occurredAt.toISOString();
      break;
    }
    case "subscription.updated": {
      // Issue #62: the plan Stripe holds now. Only a running plan's own
      // subscription moves the tier (the foreign check above refuses any
      // other); the page cap and the change allowance read `record.tier`, so
      // they follow on this one event. An update for a claimed or canceled
      // record (Stripe's own update while a checkout settles, or after a
      // cancel) changes nothing but the processed key. No state moves here.
      // Stripe does not deliver in order: an update older than the last one
      // applied is recorded as processed and moves nothing (PR #81 review).
      if (protectsPlan(record) && event.occurredAt.getTime() >= lastTierAppliedAt(record)) {
        record.tier = event.tier;
        record.processedEventKeys.push(`${TIER_APPLIED_AT}${event.occurredAt.toISOString()}`);
      }
      if (typeof event.paused === "boolean" && protectsPlan(record) && event.occurredAt.getTime() >= lastPauseStateAt(record)) {
        pauseState = event.paused;
        record.processedEventKeys.push(`${PAUSE_STATE_AT}${event.occurredAt.toISOString()}`);
      }
      break;
    }
    case "payment.failed": {
      assertTransition(record.state, "past_due");
      record.state = "past_due";
      break;
    }
    case "invoice.paid": {
      applyInvoicePaid(record, event, key);
      break;
    }
  }

  // The subscription's own mode, from the provider's `livemode` on this
  // event's object (every object of one subscription shares it), never from
  // the environment. The account page keys its mode-worded lines on it.
  record.live = eventLive;
  record.processedEventKeys.push(key);
  if (byId !== null) record.processedEventKeys.push(byId);
  const steps = stepsFor(event, pauseState);
  if (steps !== null) record.processedEventKeys.push(pendingEntry(steps, key));
  // Issue #62: a running plan's event owes a row, stored with the event itself.
  if (planWanted && (event.type === "checkout.completed" || event.type === "subscription.updated") && protectsPlan(record)) {
    record.processedEventKeys.push(`${PLAN_PENDING}${key}`);
  }
  try {
    await saveSubscription(record, root);
  } catch (err) {
    if (err instanceof SubscriptionConflictError) return { kind: "conflict", error: err };
    throw err;
  }
  return { kind: "saved", record, steps };
}

/** What follows a saved event. Best effort and never thrown, as before. */
async function runSideEffects(slug: string, steps: StepKind, publish: BillingPublishDeps): Promise<void> {
  // ADR-0034: a canceled plan's site leaves its public address, after the
  // cancel is saved. Best effort and never thrown: the SQL serving rule also
  // wants an active subscription, so the public host stops on the saved
  // state alone even if this write fails. The account page's cancel and the
  // Stripe webhook both arrive here.
  if (steps === "cancel") {
    await (publish.unpublish ?? unpublishTenant)(slug, "canceled", "billing");
    // Issue #64: a canceled plan's Business Profile connection ends with it
    // (INV-5): grants and the connection revoked, cached Content dropped, our
    // manager account taken off the profile. Best effort and never thrown,
    // like the unpublish; the outcome is logged for ops.
    await (publish.disconnectGbp ?? disconnectOnCancel)(slug);
    return;
  }
  await applyPauseToSite(slug, steps === "pause", publish);
}

/**
 * Issue #251, ADR-0034 decision 9: one rule for both pause paths. A paused
 * plan's site leaves its public address, the way the operator pause does
 * (`customer-write.ts`), and the private link keeps working. A resume brings
 * it back through the one publish step, `publishSite`, which reads the
 * provider's pause again and accepts the owner's existing review only while
 * it names these exact bytes: no new review unless the content changed.
 *
 * Runs after the record is saved, and never throws (ADR-0024's posture):
 *   paused   `unpublishTenant(slug, "paused", "billing")`. A site that is not
 *            live answers `not_live` and nothing is written, so a repeat, or
 *            Stripe's echo of an operator pause, changes nothing.
 *   resumed  only a site a pause took down: the tenant is `paused` and its
 *            last unpublish row says `paused`. A site ops took offline
 *            (`operator_hold`, `owner_takedown_request`) stays down, and a
 *            site that is live, or never was, is left alone, so a repeat
 *            publishes nothing twice. While any take-down request for the
 *            slug is still open, nothing is put up either: the business
 *            asked for it to come down, and ops has not answered yet. A refusal (QA, a stale review, the
 *            launch hold, a pause the provider still holds) writes its
 *            `refused` row with the code inside `publishSite`, which the ops
 *            business record shows, and the site stays down. No other path
 *            puts it up.
 */
async function applyPauseToSite(slug: string, paused: boolean, publish: BillingPublishDeps): Promise<void> {
  if (paused) {
    await (publish.unpublish ?? unpublishTenant)(slug, "paused", "billing");
    return;
  }
  try {
    const store = publish.store ?? publishStore();
    const state = await store.state(slug);
    if (state.status !== "paused") return;
    const last = await store.latestEvent(slug, "unpublish");
    if (last?.result !== "paused") return;
    if ((await (publish.openTakedowns ?? openTakedownCount)(slug)) > 0) {
      // Shown to ops on the business record's Publishing row, like any publish refusal.
      await store
        .logEvent(slug, { action: "refused", result: "takedown_requested", actor: "billing", siteRef: null, rules: [], at: new Date() })
        .catch(() => console.error(JSON.stringify({ event: "billing.resume_held_takedown_open", slug })));
      return;
    }
  } catch (err) {
    // A read that fails cannot tell what took the site down, or whether a take-down is open, so nothing is put up.
    console.error(JSON.stringify({ event: "billing.resume_republish_unread", slug, error: err instanceof Error ? err.name : "unknown" }));
    return;
  }
  try {
    await (publish.republish ?? ((s: string, actor: string) => publishSite(s, actor)))(slug, "billing");
  } catch (err) {
    // `publishSite` answers refusals and never throws; this guards a step that did anyway.
    console.error(JSON.stringify({ event: "billing.resume_republish_failed", slug, error: err instanceof Error ? err.name : "unknown" }));
  }
}

function applyCheckoutCompleted(
  record: SubscriptionRecord,
  event: Extract<BillingEvent, { type: "checkout.completed" }>,
): void {
  const now = event.occurredAt;
  record.state = "active";
  record.tier = event.tier;
  record.activeSessionId = event.sessionId;
  record.startedAt = record.startedAt ?? now.toISOString();
  const anchorDay = record.billingAnchorDay ?? anchorDayFrom(now);
  record.billingAnchorDay = anchorDay;
  record.currentPeriodEnd = addOneMonthClamped(now, anchorDay).toISOString();
  record.canceledAt = null;
  // Historical: set once, on the first ever activation. A resubscribe after a
  // cancel does not get a second "first published" date.
  record.publishedAt = record.publishedAt ?? now.toISOString();

  // A test checkout's first charge is recorded here, as it always was (the
  // fake has no invoices). A live first charge is recorded from its paid
  // invoice instead, with the amount actually paid, never the tier price.
  if (!event.test) return;
  const tier = tierById(event.tier);
  record.receipts.push({
    key: eventKey(event),
    type: "checkout.completed",
    at: now.toISOString(),
    tier: tier.id,
    priceUsd: tier.priceUsd,
    test: true,
    live: false,
  });
}

/**
 * One receipt row per paid invoice, with that invoice's own amount, its own
 * price's tier (null when unmapped) and its own flag. A test subscription's
 * first invoice is already the checkout row above, so it is not written
 * twice. A past-due plan whose invoice is paid (a retry on a new card) is
 * active again: the state line moves on the webhook alone (6.2).
 */
function applyInvoicePaid(record: SubscriptionRecord, event: InvoicePaidEvent, key: string): void {
  if (record.state === "past_due") {
    assertTransition(record.state, "active");
    record.state = "active";
  }
  if (event.test && event.billingReason === "subscription_create") return;
  if (record.receipts.some((r) => r.key === key)) return;
  record.receipts.push({
    key,
    type: "invoice.paid",
    at: event.occurredAt.toISOString(),
    invoiceId: event.invoiceId,
    amountPaidCents: event.amountPaidCents,
    currency: event.currency,
    tier: event.tier,
    live: !event.test,
  });
}
