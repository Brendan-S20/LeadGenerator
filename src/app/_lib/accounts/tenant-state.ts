import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import type { CanceledSite, TenantDomain } from "./notices";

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
 * Whether we hold manager access to this tenant's Google Business Profile,
 * which is what lets `EXPORT_PROFILE` render on a tenant surface. No code
 * requests or records manager access before Phase 3 (the GBP API
 * application is not yet approved), so no tenant has it. When the
 * `gbp_connections` read exists, it replaces this constant answer.
 */
export async function profileManagerAccessOf(_slug: string): Promise<boolean> {
  return false;
}

/**
 * What happens to a canceled tenant's site. No code path takes a canceled
 * tenant's site down or schedules it, so the record says `up` for every
 * tenant (INV-28 ruling item 3: no takedown before a reviewed, dated notice).
 */
export async function canceledSiteOf(_slug: string): Promise<CanceledSite> {
  return { kind: "up" };
}

/** A pause on the customer's collection (`pause_collection`, behavior void, ADR-0025). */
export interface PauseFact {
  readonly paused: true;
  /** When collection resumes by itself, or null when paused until resumed. */
  readonly resumesAt: Date | null;
}

/**
 * STUB, owed. Whether the tenant's plan is paused. The pause is made on the
 * billing provider by the console (slice 6d), and today nothing in the app
 * records it or can read it back: `SubscriptionRecord` has no pause field
 * and `BillingProvider.subscriptions` has cancel, pause and resume but no
 * read. Until one exists this answers null and the account page shows the
 * unpaused state. The interface the page needs is this function's
 * signature; the owner of the answer is the queen's call (a recorded pause
 * on the subscription record written by the console after the provider
 * confirms, or a provider read such as `subscriptions.status(sessionId)`).
 */
export async function pauseOf(_slug: string): Promise<PauseFact | null> {
  return null;
}
