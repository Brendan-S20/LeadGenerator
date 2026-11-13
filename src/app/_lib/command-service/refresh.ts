import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { CommandServiceTable, PublishEventRow, PublishReviewRow, RefreshRow } from "@/lib/providers/db";
import { isDbError } from "@/lib/providers/db/errors";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { COMMAND_SENDER_ADDRESS, COMMAND_SUPPORT_ADDRESS, namedContactOr } from "./contact";
import { refreshEmailSubject, refreshEmailText } from "./copy";
import { commandServiceOn } from "./store";

/**
 * Issue #70: the quarterly refresh. The /ops queue lists every Command tenant
 * on an active or past-due plan with the day its next refresh is due: 91 days
 * after the last refresh started, or after the plan started for a tenant
 * with none. The work itself goes through tools that already exist:
 *
 *   1. Start: an operator records the season note (what to bring forward this
 *      season: services in demand, hours, photos). The note is an operator's
 *      brief and never reaches the model or the page: a model fed free text
 *      could state a fact that is not on record (INV-9, hard rule 5).
 *   2. Change: fact edits through the existing fact edit flow (ADR-0039, ADR-0041:
 *      the owner confirms paid-tenant edits), owner photos through the photo
 *      link, and a regenerate in /ops/generation (ADR-0023).
 *   3. Owner review: a regenerate makes the owner's last review stale, so the
 *      site cannot publish again until the owner confirms the new pages in
 *      /account (ADR-0034 decisions 3 and 5).
 *   4. Close: the operator writes what changed, one line each. Close refuses
 *      until the owner confirmed a review after the refresh started, so the
 *      what-changed email never describes pages the owner has not reviewed.
 *   5. Email: the owner gets the what-changed list from the support address,
 *      only while COMMAND_SERVICE_ENABLED is true.
 */

export const REFRESH_INTERVAL_DAYS = 91;
/** A tenant shows as due this many days before its due day, so ops can plan the season. */
export const REFRESH_LEAD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CommandTenant {
  readonly slug: string;
  readonly state: SubscriptionState;
  readonly tier: string | null;
  readonly startedAt: string | null;
}

export type RefreshStatus = "open" | "overdue" | "due" | "upcoming";

export interface RefreshQueueRow {
  readonly slug: string;
  readonly dueAt: string;
  readonly status: RefreshStatus;
  /** The refresh in progress, if any. */
  readonly open: RefreshRow | null;
  /** The last closed refresh, if any. */
  readonly last: RefreshRow | null;
}

/** Command tenants on a live plan, each with its due day; open and soonest due first. */
export function refreshQueue(tenants: readonly CommandTenant[], refreshes: readonly RefreshRow[], now: Date): RefreshQueueRow[] {
  const rows: RefreshQueueRow[] = [];
  for (const t of tenants) {
    if (t.tier !== "command" || (t.state !== "active" && t.state !== "past_due")) continue;
    const mine = refreshes.filter((r) => r.slug === t.slug).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const open = mine.find((r) => r.closedAt === null) ?? null;
    const last = mine.find((r) => r.closedAt !== null) ?? null;
    const from = mine[0]?.startedAt ?? t.startedAt ?? now.toISOString();
    const due = new Date(new Date(from).getTime() + REFRESH_INTERVAL_DAYS * DAY_MS);
    const status: RefreshStatus =
      open !== null ? "open" : due.getTime() <= now.getTime() ? "overdue" : due.getTime() - REFRESH_LEAD_DAYS * DAY_MS <= now.getTime() ? "due" : "upcoming";
    rows.push({ slug: t.slug, dueAt: due.toISOString(), status, open, last });
  }
  const rank: Record<RefreshStatus, number> = { open: 0, overdue: 1, due: 2, upcoming: 3 };
  return rows.sort((a, b) => rank[a.status] - rank[b.status] || a.dueAt.localeCompare(b.dueAt) || a.slug.localeCompare(b.slug));
}

/** The changes as the email lists them: one per non-empty line, without a leading dash. */
export function changeLines(changes: string): string[] {
  return changes
    .split("\n")
    .map((l) => l.replace(/^\s*[-*]\s*/, "").trim())
    .filter((l) => l.length > 0);
}

export type CloseRefusal = "not_open" | "no_review" | "invalid" | "style" | "failed";

/** U+2014, written as an escape so this file holds none (house rule 10). */
const EM_DASH = "\u2014";

/**
 * Closes an open refresh with what changed, once the owner has confirmed a
 * review of the site after the refresh started (ADR-0034). A live site must
 * also have published after the refresh started, so the email describes
 * what the public sees.
 */
export async function closeRefresh(
  slug: string,
  id: string,
  input: { readonly changes: string; readonly at: Date },
  deps: {
    readonly table: CommandServiceTable;
    readonly latestReview: () => Promise<PublishReviewRow | null>;
    readonly live: () => Promise<boolean>;
    readonly latestPublish: () => Promise<PublishEventRow | null>;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: CloseRefusal }> {
  if (changeLines(input.changes).length === 0) return { ok: false, reason: "invalid" };
  // The lines go to the owner word for word: no em dash (ruling on #70, item 6).
  if (input.changes.includes(EM_DASH)) return { ok: false, reason: "style" };
  try {
    const open = (await deps.table.listRefreshes(slug)).find((r) => r.id === id && r.closedAt === null);
    if (!open) return { ok: false, reason: "not_open" };
    const review = await deps.latestReview();
    if (!review || review.confirmedAt < open.startedAt) return { ok: false, reason: "no_review" };
    if (await deps.live()) {
      const published = await deps.latestPublish();
      if (!published || published.at < open.startedAt) return { ok: false, reason: "no_review" };
    }
    const closed = await deps.table.closeRefresh(slug, id, { changes: changeLines(input.changes).join("\n"), at: input.at });
    return closed ? { ok: true } : { ok: false, reason: "not_open" };
  } catch (error) {
    return { ok: false, reason: isDbError(error) && error.kind === "invalid_request" ? "invalid" : "failed" };
  }
}

export function refreshMessage(
  slug: string,
  refresh: RefreshRow,
  party: { readonly businessName: string; readonly ownerEmail: string; readonly siteUrl: string; readonly contact: string },
): EmailMessage {
  return {
    to: party.ownerEmail,
    from: COMMAND_SENDER_ADDRESS,
    replyTo: COMMAND_SUPPORT_ADDRESS,
    template: "quarterly_refresh",
    data: {
      businessName: party.businessName,
      tenantSlug: slug,
      siteUrl: party.siteUrl,
      subject: refreshEmailSubject(party.businessName),
      text: refreshEmailText({ businessName: party.businessName, siteUrl: party.siteUrl, changes: changeLines(refresh.changes ?? ""), contact: party.contact }),
    },
  };
}

export type EmailRefusal = "flag_off" | "no_sender" | "no_recipient" | "not_closed" | "failed";

/** Sends the what-changed email for a closed refresh, once, and records it. */
export async function emailRefresh(
  slug: string,
  id: string,
  party: { readonly businessName: string; readonly ownerEmail: string | null; readonly siteUrl: string },
  deps: { readonly table: CommandServiceTable; readonly email: TransactionalEmail | null; readonly enabled?: boolean; readonly now?: Date },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: EmailRefusal }> {
  if (!(deps.enabled ?? commandServiceOn())) return { ok: false, reason: "flag_off" };
  if (!deps.email) return { ok: false, reason: "no_sender" };
  if (!party.ownerEmail) return { ok: false, reason: "no_recipient" };
  try {
    const refresh = (await deps.table.listRefreshes(slug)).find((r) => r.id === id);
    if (!refresh || refresh.closedAt === null || refresh.emailedAt !== null) return { ok: false, reason: "not_closed" };
    const contact = namedContactOr(await deps.table.contactOf(slug));
    refuseSampleTenant(slug, "transactional_email");
    await deps.email.send(refreshMessage(slug, refresh, { ...party, ownerEmail: party.ownerEmail, contact }));
    await deps.table.markRefreshEmailed(slug, id, deps.now ?? new Date());
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
