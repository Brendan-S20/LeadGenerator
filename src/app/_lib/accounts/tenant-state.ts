import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { subscriptionLifecycleFromEnv, type SubscriptionInspection, type SubscriptionReader } from "@/lib/providers/billing";
import { isFullInspection, type BillingRead, type BillRead } from "./billing-lines";
import type { CanceledSite, TenantDomain } from "./notices";
import { publishStore } from "@/app/_lib/publish/store";
import type { TenantStatus } from "@/lib/providers/db/types";
import { managerAccessOf } from "@/app/_lib/gbp/manager";
import { appGbpStore } from "@/app/_lib/gbp/wiring";

/**
 * The facts a tenant surface (the account page, the receipt, the cancel
 * notices) reads before it says anything about a domain, a profile, a site
 * or a pause. Each answer comes from a record, and where no record exists yet
 * the answer is the one that claims nothing (INV-26 ruling 2026-09-27).
 */

const BACKEND = selectDataBackend();

/**
 * The domain record. `registered` needs a domain registered through us with
 * the customer as registrant of record; no registration record exists in the
 * schema yet (ADR-0013's mechanism and INV-27 items 1 to 4 are unbuilt), so
 * no tenant can be `registered` and every tenant surface renders
 * `EXPORT_SITE_NO_DOMAIN`. A `tenants.custom_domain` the customer attached is
 * `brought`: we have not verified its registrant. Files mode has no domain
 * column at all.
 */
export async function tenantDomainOf(slug: string, backend: DataBackend = BACKEND): Promise<TenantDomain> {
  if (backend === "files") return { kind: "none" };
  const tenant = await storeDb().tenants.getBySlug(slug);
  return tenant?.customDomain ? { kind: "brought" } : { kind: "none" };
}

/**
 * The zone owner facing dates use for this tenant: its confirmed state
 * (`business_facts.region`), Eastern when the record names none or cannot
 * be read (ADR-0033). A failed read never stops a notice; it only falls
 * back to Eastern, which is what every notice said before.
 */
export async function ownerTimeZoneOf(slug: string): Promise<string> {
  try {
    return ownerTimeZone((await loadProspect(slug))?.facts.region);
  } catch {
    return ownerTimeZone(null);
  }
}

/**
 * Whether we hold manager access to this tenant's Google Business Profile,
 * which is what lets `EXPORT_PROFILE` render on a tenant surface. It reads
 * the recorded, accepted manager invitation (the manager model, finding 4 on
 * PR #147): false while `GBP_ENABLED` is false, false with no app store (the
 * postgres store waits on 0046 and 0051), and false unless the newest
 * invitation is accepted, no removal was asked for, and its connection is
 * live. Today every tenant is false.
 */
export async function profileManagerAccessOf(slug: string): Promise<boolean> {
  try {
    return await managerAccessOf(slug, { store: appGbpStore() });
  } catch {
    // A failed read claims nothing (INV-26 ruling 2026-09-27).
    return false;
  }
}

export interface CanceledSiteDeps {
  readonly loadRecord: (slug: string) => Promise<Pick<SubscriptionRecord, "state">>;
  readonly publishState: (slug: string) => Promise<{ readonly status: TenantStatus; readonly publishedAt: string | null }>;
}

export function defaultCanceledSiteDeps(): CanceledSiteDeps {
  return { loadRecord: (slug) => loadSubscription(slug), publishState: (slug) => publishStore().state(slug) };
}

/**
 * What is true of a canceled tenant's site right now. A cancel takes the site
 * off its public address (ADR-0034: `unpublishTenant(slug, "canceled",
 * "billing")` after the cancel is saved), and the SQL serving rule also wants
 * an active plan, so a canceled plan's site is not served even if that write
 * failed. The answer is the owner's own test (`isLiveForOwner`, the one
 * Overview reads): `up` only while the site is published on a plan it is
 * served on, otherwise `offline`. Files and postgres modes read the same two
 * stores through the backend that is installed. `takedown_scheduled` is not
 * produced here: a period-end cancel is read from Stripe's `cancel_at`
 * (`billing-lines.ts`) while the plan is still active.
 *
 * A failed read answers `offline`, never `up`. Every caller reaches this for a
 * canceled record, which the serving rule never serves, so `offline` is the
 * answer the rule gives and the only approved line that does not promise a
 * site we cannot see; `up` would promise one. Never throws. Logs the failure
 * by class only (ADR-0024 decision 2).
 */
export async function canceledSiteOf(slug: string, deps: CanceledSiteDeps = defaultCanceledSiteDeps()): Promise<CanceledSite> {
  try {
    // Loaded here, not at the top: publish.ts imports this module.
    const { isLiveForOwner } = await import("@/app/_lib/publish/publish");
    const [record, state] = await Promise.all([deps.loadRecord(slug), deps.publishState(slug)]);
    return isLiveForOwner(state, record) ? { kind: "up" } : { kind: "offline" };
  } catch (err) {
    console.error(`[account] canceled site read failed: ${errorLabel(err)}`);
    return { kind: "offline" };
  }
}

/** A pause on the customer's collection (`pause_collection`, behavior void, ADR-0025). */
export interface PauseFact {
  readonly paused: true;
  /** When collection resumes by itself, or null when paused until resumed. */
  readonly resumesAt: Date | null;
}

/** The provider could not be read, so whether the plan is paused is not known. */
export const PAUSE_UNKNOWN = "unknown" as const;

export type PauseRead = PauseFact | null | typeof PAUSE_UNKNOWN;

export interface PauseDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly loadRecord: (slug: string) => Promise<SubscriptionRecord>;
  /** The lifecycle and its read the env selects, as the console's writer selects them. */
  readonly controls: (env: Readonly<Record<string, string | undefined>>) => SubscriptionReader;
}

export function defaultPauseDeps(): PauseDeps {
  return {
    env: process.env,
    loadRecord: (slug) => loadSubscription(slug),
    controls: (env) => subscriptionLifecycleFromEnv(env, () => currentFakeBilling().subscriptions),
  };
}

/**
 * Whether the tenant's plan is paused, from the billing provider's own read
 * (`subscriptions.inspect`, sprint ff wave 3): the pause is made at the
 * provider by the console (slice 6d), so the provider is the record. Three
 * answers, and the page says something only on the first two:
 *   PauseFact  collection is paused: the page shows the approved paused line.
 *   null       the provider says it is not paused: the ordinary state line.
 *   "unknown"  there is no subscription session to read, or the read failed
 *              or was refused (no key, live billing off, a network fault).
 *              The page then shows NEITHER the paused line NOR the active
 *              line, and no renewal date. Both lines are claims about money
 *              ("You won't be charged for the time it's paused", "paid for"),
 *              and a failed read cannot tell them apart, so the page claims
 *              neither rather than guess; the site link and the customer's own
 *              cancel stay (INV-27, L4). A line for the unknown case would be
 *              new customer copy, which compliance approves first.
 * Never throws. Logs the failure by class only (ADR-0024 decision 2).
 */
export async function pauseOf(slug: string, deps: PauseDeps = defaultPauseDeps()): Promise<PauseRead> {
  try {
    const record = await deps.loadRecord(slug);
    if (!record.activeSessionId) return PAUSE_UNKNOWN;
    const inspection = await deps.controls(deps.env).inspect({ sessionId: record.activeSessionId });
    return pauseFrom(inspection);
  } catch (err) {
    console.error(`[account] pause read failed: ${errorLabel(err)}`);
    return PAUSE_UNKNOWN;
  }
}

/** The pause an inspection states. */
function pauseFrom(inspection: SubscriptionInspection): PauseFact | null {
  if (!inspection.paused) return null;
  return { paused: true, resumesAt: inspection.resumesAt ? new Date(inspection.resumesAt.getTime()) : null };
}

/** The pause a billing read states, or unknown when the read is. */
export function pauseOfRead(read: BillingRead): PauseRead {
  return read.kind === "read" ? pauseFrom(read.inspection) : PAUSE_UNKNOWN;
}

/**
 * The account page's one provider read (`subscriptions.inspect`), for the
 * pause, the live renewal line's next charge and the past-due retry date
 * (docs/03 INV-28, sprint hh ruling). The same deps and the same posture as
 * `pauseOf`: no session, a failed or refused read, or an inspection missing
 * the sprint hh fields (`live`, `nextChargeAt`, `nextPaymentAttemptAt`) is
 * unknown, never a guess. Never throws; logs the failure by class only.
 */
export async function billingReadOf(slug: string, deps: PauseDeps = defaultPauseDeps()): Promise<BillingRead> {
  try {
    const record = await deps.loadRecord(slug);
    if (!record.activeSessionId) return { kind: "unknown" };
    const inspection = await deps.controls(deps.env).inspect({ sessionId: record.activeSessionId });
    return isFullInspection(inspection) ? { kind: "read", inspection } : { kind: "unknown" };
  } catch (err) {
    console.error(`[account] billing read failed: ${errorLabel(err)}`);
    return { kind: "unknown" };
  }
}

/** The unpaid bill the cancel wording states. No session or a failed read is unknown, never none. Never throws. */
export async function waitingBillOf(slug: string, deps: PauseDeps = defaultPauseDeps()): Promise<BillRead> {
  try {
    const record = await deps.loadRecord(slug);
    if (!record.activeSessionId) return { kind: "unknown" };
    return await deps.controls(deps.env).waitingBill({ sessionId: record.activeSessionId });
  } catch (err) {
    console.error(`[account] bill read failed: ${errorLabel(err)}`);
    return { kind: "unknown" };
  }
}

/** Whether an ended plan's last bill was let go. No session or a failed read is false, so the page keeps its usual line. Never throws. */
export async function lastBillLetGoOf(slug: string, deps: PauseDeps = defaultPauseDeps()): Promise<boolean> {
  try {
    const record = await deps.loadRecord(slug);
    if (!record.activeSessionId) return false;
    return await deps.controls(deps.env).lastBillLetGo({ sessionId: record.activeSessionId });
  } catch (err) {
    console.error(`[account] last bill read failed: ${errorLabel(err)}`);
    return false;
  }
}

/** A thrown value as a class label (plus a BillingError kind), never a message. */
function errorLabel(err: unknown): string {
  if (!(err instanceof Error)) return "non_error";
  const name = /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(err.name) ? err.name : "Error";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" && /^[a-z_]{1,40}$/.test(kind) ? `${name}.${kind}` : name;
}
