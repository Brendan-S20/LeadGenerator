import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import { OWNER_SITE_LABEL, OWNER_SITE_NOTE, type OwnerSiteStatus } from "@/app/_lib/status/model";
import { HELD_LINES } from "@/app/_lib/publish/copy";
import type { OwnerHoldReason } from "@/app/_lib/publish/publish";
import type { ClaimedFactsState } from "../status";
import type { StatusPanel } from "../status-panel";
import { tabHref } from "./tabs";

/**
 * The portal's Overview (issue #172), as data: each of the issue's questions
 * answered from what `page.tsx` already read, and nothing read here. Pure, so
 * the test can ask every question of a fixture without a session or a store.
 *
 *   Is my site live?                 `site`, the phase 1 site dimension in owner words
 *   What do I need to approve?       `waiting`
 *   What requests are open, when due `openRequests`
 *   Included changes left            `changes`
 *   What plan and domain             `plan`, `domain` (the "Your site" panel's own rows)
 *   Direct links                     `links`
 */

export type WaitingKey = "confirm_facts" | "review_pages" | "add_address" | "update_card" | "choose_plan";

export interface WaitingItem {
  readonly key: WaitingKey;
  readonly label: string;
  readonly href: string;
}

export interface OpenRequest {
  readonly summary: string;
  readonly status: string;
  /** "Due Nov 20, 2026", or null when nothing sets a date. */
  readonly due: string | null;
}

export type LinkKey = "request_change" | "get_help" | "cancel" | "export";

export interface OverviewLink {
  readonly key: LinkKey;
  readonly label: string;
  readonly href: string;
}

export interface PortalOverview {
  readonly site: {
    readonly status: OwnerSiteStatus;
    readonly label: string;
    /** Overview's note: the held line while ops holds the site (issue #251), else the status note. */
    readonly note: string;
    /** The status note alone. My site's card reads this: its offline box already says the held line. */
    readonly statusNote: string;
    readonly href: string | null;
  };
  readonly waiting: readonly WaitingItem[];
  /** A line under an empty list, when something is being handled by us. */
  readonly waitingNote: string | null;
  /** Null when the plan has no change requests (no plan yet, or canceled). */
  readonly openRequests: readonly OpenRequest[] | null;
  readonly changes: { readonly left: number; readonly limit: number; readonly period: string } | null;
  readonly plan: string;
  readonly planDetail: string | null;
  readonly domain: string;
  readonly links: readonly OverviewLink[];
}

export interface OverviewInput {
  readonly subscription: Pick<SubscriptionRecord, "state">;
  readonly ownerSite: OwnerSiteStatus;
  /** The site's public address while live, else null. */
  readonly publicAddress: string | null;
  /** The private share link, or null when none can be minted. */
  readonly previewLink: string | null;
  /** The confirm step's gate kind as the page will draw it (`off` when the step does not show). */
  readonly facts: ClaimedFactsState;
  /** The review step is open and these pages are not confirmed. */
  readonly reviewNeeded: boolean;
  /** The owner address step asks for a street. */
  readonly addressNeeded: boolean;
  readonly panel: StatusPanel;
  readonly change: OwnerChangeRequestView | null;
  /** A cancel is already scheduled at the period end. */
  readonly cancelScheduled: boolean;
  /**
   * The account's own approved state line (`accountModel(...).line`) when the
   * plan is paused, past due or canceled, so Overview says it under the plan;
   * null otherwise. The scheduled-cancel line, when set, wins; either wins over the panel's test-mode note.
   */
  readonly planStateLine?: string | null;
  /** The owner pays or has paid: only then is the export link offered (the export card shows only then). */
  readonly exportOffered?: boolean;
  readonly cancelScheduledLine?: string | null;
  /**
   * Issue #251: why ops holds the public site offline, when My site shows the
   * held box in place of Confirm and publish; null or omitted otherwise. The
   * site card then reads the same held line, and no change request is offered.
   */
  readonly held?: OwnerHoldReason | null;
  /** Issue #251: the plan reads paused. No change request is offered (the plan is unpaid and the site offline). */
  readonly paused?: boolean;
  readonly timeZone: string;
}

export const WAITING_LABEL: Readonly<Record<WaitingKey, string>> = {
  confirm_facts: "Confirm the facts on your site",
  review_pages: "Review your pages before they go public",
  add_address: "Add your business street address",
  update_card: "Update your card",
  choose_plan: "Choose a plan",
};

export const NOTHING_WAITING = "Nothing needs your approval right now.";
export const FACT_REPORT_OPEN = "We are checking the facts you reported. There is nothing for you to do until we finish.";
export const NO_OPEN_REQUESTS = "No open requests.";

export const LINK_LABEL: Readonly<Record<LinkKey, string>> = {
  request_change: "Request a change",
  get_help: "Get help",
  cancel: "Cancel",
  export: "Request an export",
};

const REQUEST_STATUS: Readonly<Record<string, string>> = { received: "Received", in_progress: "In progress", done: "Done" };

export function dueLabel(iso: string, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
  return `Due ${fmt.format(new Date(iso))}`;
}

function onPlan(state: SubscriptionRecord["state"]): boolean {
  return state === "active" || state === "past_due";
}

/**
 * The account's own state line to show under Plan on Overview: paused, past
 * due and canceled, the same line Plan & domain shows. Paused joined with
 * #251, whose line says the public site is offline while paused.
 */
export function planStateLineFor(displayState: string, line: string | null): string | null {
  return displayState === "paused" || displayState === "past_due" || displayState === "canceled" ? line : null;
}

/**
 * Issue #255 item 2 (compliance finding 3 on #252): the paused line says the
 * public site is offline. While a pause's take-down has failed the site is
 * still live, so the line would sit under "Paid site live" and contradict it.
 * Until the retry lands, no state line is shown; the site card tells the truth.
 */
export function pausedLineHeldBack(displayState: string, ownerSite: OwnerSiteStatus): boolean {
  if (displayState !== "paused") return false;
  return ownerSite === "paid_live" || ownerSite === "live_unreviewed" || ownerSite === "live_past_due" || ownerSite === "test_live" || ownerSite === "test_live_unreviewed";
}

/**
 * Paid or previously paid: the only owners the export lines ("The site and
 * the writing are yours. Ask and we export them to you.") speak to, as before
 * the portal. An unpaid claimed owner is not offered them; widening that is
 * Brendan's legal call (Product GATE on PR #247).
 */
export function exportOfferedFor(subscription: Pick<SubscriptionRecord, "state" | "startedAt">): boolean {
  return subscription.state === "active" || subscription.state === "past_due" || subscription.state === "canceled" || subscription.startedAt !== null;
}

export function portalOverview(input: OverviewInput): PortalOverview {
  const { subscription, change, panel } = input;
  const siteHref = input.publicAddress ? `https://${input.publicAddress}` : input.previewLink;

  const waiting: WaitingItem[] = [];
  const add = (key: WaitingKey, href: string) => waiting.push({ key, label: WAITING_LABEL[key], href });
  if (input.addressNeeded) add("add_address", tabHref("site", "owner-address"));
  if (input.facts === "needs_confirmation") add("confirm_facts", tabHref("site", "facts-heading"));
  if (input.reviewNeeded) add("review_pages", tabHref("site", "publish-h"));
  if (subscription.state === "past_due") add("update_card", tabHref("plan", "update-card"));
  if (panel.next.key === "choose_plan") add("choose_plan", tabHref("plan", "plans"));

  const openRequests =
    change === null
      ? null
      : change.rows
          .filter((r) => r.status !== "done")
          .slice()
          .sort((a, b) => (a.dueAt ?? "").localeCompare(b.dueAt ?? ""))
          .map((r) => ({
            summary: r.summary,
            status: REQUEST_STATUS[r.status] ?? "Received",
            due: r.dueAt ? dueLabel(r.dueAt, input.timeZone) : null,
          }));

  const planRow = panel.rows.find((r) => r.key === "plan");
  const domainRow = panel.rows.find((r) => r.key === "domain");

  const links: OverviewLink[] = [];
  const link = (key: LinkKey, href: string) => links.push({ key, label: LINK_LABEL[key], href });
  // Issue #251: a held site cannot go public from here, and a paused plan is
  // unpaid with its site offline, so neither invites a change request.
  const held = input.held ?? null;
  if (change !== null && held === null && input.paused !== true) link("request_change", tabHref("requests", "change-requests-h"));
  link("get_help", tabHref("help"));
  if (onPlan(subscription.state)) link("cancel", tabHref("plan", "cancel"));
  if (input.exportOffered !== false) link("export", tabHref("help", "export"));

  return {
    site: {
      status: input.ownerSite,
      label: OWNER_SITE_LABEL[input.ownerSite],
      note: held !== null ? HELD_LINES[held] : OWNER_SITE_NOTE[input.ownerSite],
      statusNote: OWNER_SITE_NOTE[input.ownerSite],
      href: siteHref,
    },
    waiting,
    waitingNote: waiting.length === 0 && input.facts === "held" ? FACT_REPORT_OPEN : null,
    openRequests,
    changes:
      change === null
        ? null
        : {
            left: Math.max(0, change.allowance.limit - change.used),
            limit: change.allowance.limit,
            period: change.allowance.period === "quarter" ? "this quarter" : "this month",
          },
    plan: planRow?.value ?? "No plan yet",
    planDetail: input.cancelScheduledLine ?? input.planStateLine ?? planRow?.detail ?? null,
    domain: domainRow?.value ?? "Not connected",
    links,
  };
}
