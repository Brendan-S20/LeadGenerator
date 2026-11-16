import { BILLING_STATUSES, CUSTOMER_STAGES, SITE_VISIBILITIES, type BillingStatus, type CustomerStage, type SiteVisibility } from "@/app/_lib/status/model";
import type { HomeAction } from "./home-actions";
import type { ProspectRow } from "./prospects";
import type { SiteStatus } from "./site-status";

/**
 * The Businesses list (issue #170): the business name first, then its customer
 * stage, what a visitor gets at its address, its plan, the next action and
 * when it last changed. Filters for stage, site visibility, billing and tasks
 * due are plain GET links (INV-28 clause 5 allows no form here), combined in
 * the query string. Pure: the page does the reads.
 */

export type BusinessTab = "overview" | "facts" | "site" | "requests" | "photos" | "billing" | "activity";

export const BUSINESS_TABS: ReadonlyArray<{ id: BusinessTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "facts", label: "Facts" },
  { id: "site", label: "Site" },
  { id: "requests", label: "Requests" },
  { id: "photos", label: "Photos" },
  { id: "billing", label: "Billing & domain" },
  { id: "activity", label: "Activity" },
];

/** The record's address, on a tab. Overview is the bare path, so an old bookmark lands there. */
export function recordHref(slug: string, tab: BusinessTab = "overview"): string {
  const base = `/ops/prospects/${encodeURIComponent(slug)}`;
  return tab === "overview" ? base : `${base}?tab=${tab}`;
}

export interface BusinessListRow {
  readonly prospect: ProspectRow;
  readonly site: SiteStatus | null;
  readonly stage: CustomerStage | null;
  /** This business's open tasks from the work queue, in Home's order (overdue first). */
  readonly tasks: readonly HomeAction[];
}

export interface NextAction {
  readonly label: string;
  readonly href: string;
  /** True when a task is past its due time. */
  readonly late: boolean;
  /** True when the next step is someone else's (the owner, a build): shown as words, not as a button. */
  readonly waiting?: boolean;
}

/** The one next action for a business: its most urgent open task, else what its stage waits on. */
export function nextActionOf(row: BusinessListRow): NextAction {
  const slug = row.prospect.slug;
  const task = row.tasks[0];
  if (task) return { label: task.task, href: task.href ?? recordHref(slug), late: task.overdue };
  if (row.prospect.generation === "failed") return { label: "Fix the failed build", href: recordHref(slug, "site"), late: false };
  if (row.prospect.phoneOnFile === false) return { label: "Add a phone number", href: recordHref(slug, "facts"), late: false };
  const visibility = row.site?.publish.bucket ?? "unread";
  switch (row.stage) {
    case null:
      return { label: "Check its status", href: recordHref(slug), late: false };
    case "new_request":
    case "researching":
      return row.prospect.generation === "generating"
        ? { label: "Wait for the draft build", href: recordHref(slug, "site"), late: false, waiting: true }
        : { label: "Build the draft site", href: recordHref(slug, "site"), late: false };
    case "draft_ready":
      return visibility === "outreach"
        ? { label: "Wait for the owner to claim it", href: recordHref(slug), late: false, waiting: true }
        : { label: "Review the draft site", href: recordHref(slug, "site"), late: false };
    case "awaiting_business_review":
      return { label: "Wait for the business to confirm its facts", href: recordHref(slug, "facts"), late: false, waiting: true };
    case "ready_to_subscribe":
      return { label: "Wait for the business to subscribe", href: recordHref(slug, "billing"), late: false, waiting: true };
    case "active_customer":
      return visibility === "offline"
        ? { label: "Find out why the paid site is offline", href: recordHref(slug, "site"), late: false }
        : { label: "Nothing due", href: recordHref(slug), late: false, waiting: true };
    case "paused_or_canceled":
      return { label: "Check the plan and the site", href: recordHref(slug, "billing"), late: false };
  }
}

/** When the record last changed, from what the stores date: the build, a failed build, the publish. Null when none is dated. */
export function updatedOf(row: BusinessListRow): string | null {
  const dates = [row.prospect.finishedAt, row.prospect.failure?.at ?? null, row.site?.publish.publishedAt ?? null].filter(
    (d): d is string => typeof d === "string" && Number.isFinite(Date.parse(d)),
  );
  return dates.length === 0 ? null : dates.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

// ----------------------------------------------------------------- filters

export interface BusinessFilters {
  readonly stage: CustomerStage | null;
  readonly site: SiteVisibility | null;
  readonly billing: BillingStatus | null;
  /** Only businesses with an open task. */
  readonly due: boolean;
  /** The technical detail table instead of the cards. */
  readonly detail: boolean;
}

type Raw = string | string[] | undefined;
const one = (v: Raw): string | undefined => (typeof v === "string" ? v : undefined);

export function businessFiltersOf(q: Readonly<Record<string, Raw>>): BusinessFilters {
  const stage = one(q.stage);
  // `status` is the #97 parameter name; old links that carry it still filter by site.
  const site = one(q.site) ?? one(q.status);
  const billing = one(q.billing);
  return {
    stage: (CUSTOMER_STAGES as readonly string[]).includes(stage ?? "") ? (stage as CustomerStage) : null,
    site: (SITE_VISIBILITIES as readonly string[]).includes(site ?? "") ? (site as SiteVisibility) : null,
    billing: (BILLING_STATUSES as readonly string[]).includes(billing ?? "") ? (billing as BillingStatus) : null,
    due: one(q.due) === "1",
    detail: one(q.view) === "detail",
  };
}

export function applyBusinessFilters(rows: readonly BusinessListRow[], f: BusinessFilters): BusinessListRow[] {
  return rows.filter(
    (r) =>
      (f.stage === null || r.stage === f.stage) &&
      (f.site === null || r.site?.publish.bucket === f.site) &&
      (f.billing === null || (r.site?.plan.status ?? "unread") === f.billing) &&
      (!f.due || r.tasks.length > 0),
  );
}

/** The list's address with one filter changed and the rest kept. `null` clears it. */
export function filterHref(f: BusinessFilters, change: Partial<Record<"stage" | "site" | "billing" | "due" | "view", string | null>>): string {
  const params = new URLSearchParams();
  const pick = <K extends keyof typeof change>(key: K, current: string | null) => {
    const value = key in change ? change[key] : current;
    if (value) params.set(key, value);
  };
  pick("stage", f.stage);
  pick("site", f.site);
  pick("billing", f.billing);
  pick("due", f.due ? "1" : null);
  pick("view", f.detail ? "detail" : null);
  const qs = params.toString();
  return qs ? `/ops/businesses?${qs}` : "/ops/businesses";
}

export function anyFilter(f: BusinessFilters): boolean {
  return f.stage !== null || f.site !== null || f.billing !== null || f.due;
}

/** The text the search box matches against: the name, the city, the slug. Lower case. */
export function searchTextOf(row: BusinessListRow): string {
  return [row.prospect.businessName, row.prospect.city, row.prospect.slug].filter(Boolean).join(" ").toLowerCase();
}
