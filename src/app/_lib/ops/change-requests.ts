import type { NextRequest } from "next/server";
import type { ResolvedOpsSession } from "./accounts-db";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { businessDayDueDate, changeRequestUrgency, type ChangeRequestUrgency } from "@/app/_lib/change-requests/allowance";
import type { TierId } from "@/lib/providers/billing";
import { loadSubscription } from "@/app/_lib/billing/store";
import { ownerTimeZoneOf } from "@/app/_lib/accounts/tenant-state";
import { opsSessionCookieValue } from "./write-session";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { recordOpsAudit, withAuditFlag } from "./write-audit";
import type { ChangeRequestRow, ChangeRequestStatus, ChangeRequestsTable } from "@/lib/providers/db";
import { isChangeRequestStatus, validChangeRequestId } from "@/lib/providers/db/change-requests";
import type { FactEditRow, FactEditsTable } from "@/lib/providers/db/types";
import { factEditStore } from "./fact-edit-store";

export interface OpsChangeRequestRow {
  readonly request: ChangeRequestRow;
  readonly tier: TierId;
  readonly dueAt: string;
  readonly urgency: ChangeRequestUrgency;
  /** Fact edits naming this request, newest first (issue #99). Mark done records the newest. */
  readonly edits: readonly FactEditRow[];
}

/** A done request and the fact edit that closed it, when one did (issue #99). */
export interface OpsDoneChangeRequestRow {
  readonly request: ChangeRequestRow;
  readonly closedBy: FactEditRow | null;
}

export interface OpsChangeRequestDeps {
  readonly now?: Date;
  readonly store?: Pick<ChangeRequestsTable, "listForOpsOpen">;
  /** The fact edit ledger, for the edits that name each open request (issue #99). */
  readonly edits?: Pick<FactEditsTable, "listBySlug">;
  /** The tenant's current tier, or null without one. Defaults to the subscription store. */
  readonly tierFor?: (slug: string) => Promise<TierId | null>;
  /** The owner's time zone, whose calendar the due date counts on (issue #620). */
  readonly timeZoneFor?: (slug: string) => Promise<string>;
}

/**
 * Every open request with its due date and urgency, soonest due first (issue
 * #63). The due date counts business days on the owner's calendar at the
 * tenant's current tier; a tenant with no tier is held to Foundation's five.
 */
export async function listOpenChangeRequests(deps: OpsChangeRequestDeps = {}): Promise<OpsChangeRequestRow[]> {
  const now = deps.now ?? new Date();
  const tierFor = deps.tierFor ?? (async (slug: string) => (await loadSubscription(slug)).tier ?? null);
  const timeZoneFor = deps.timeZoneFor ?? ownerTimeZoneOf;
  const rows = await (deps.store ?? changeRequestStore()).listForOpsOpen();
  const edits = editsByRequest(deps.edits ?? factEditStore());
  const out = await Promise.all(
    rows.map(async (request): Promise<OpsChangeRequestRow> => {
      const tier = (await tierFor(request.slug)) ?? "foundation";
      const timeZone = await timeZoneFor(request.slug);
      const due = businessDayDueDate(new Date(request.requestedAt), tier, timeZone);
      return { request, tier, dueAt: due.toISOString(), urgency: changeRequestUrgency(due, now, timeZone), edits: await edits(request.slug, request.id) };
    }),
  );
  return out.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.request.requestedAt.localeCompare(b.request.requestedAt));
}

/** Reads each tenant's edits once and answers the ones naming a request. */
function editsByRequest(ledger: Pick<FactEditsTable, "listBySlug">): (slug: string, id: string) => Promise<FactEditRow[]> {
  const bySlug = new Map<string, Promise<FactEditRow[]>>();
  return async (slug, id) => {
    let rows = bySlug.get(slug);
    if (!rows) {
      rows = ledger.listBySlug(slug);
      bySlug.set(slug, rows);
    }
    return (await rows).filter((e) => e.changeRequestId === id);
  };
}

export const RECENT_DONE_LIMIT = 20;

/** The latest done requests and their closing edits, newest first (issue #99). */
export async function listRecentDoneChangeRequests(
  deps: { readonly store?: Pick<ChangeRequestsTable, "listForOpsRecentDone">; readonly edits?: Pick<FactEditsTable, "listBySlug"> } = {},
): Promise<OpsDoneChangeRequestRow[]> {
  const rows = await (deps.store ?? changeRequestStore()).listForOpsRecentDone(RECENT_DONE_LIMIT);
  const edits = editsByRequest(deps.edits ?? factEditStore());
  return Promise.all(
    rows.map(async (request) => ({
      request,
      closedBy: request.closedByEditId === null ? null : ((await edits(request.slug, request.id)).find((e) => e.id === request.closedByEditId) ?? null),
    })),
  );
}

export function changeRequestRefusal(): Response {
  return new Response("Change request action refused.", { status: 400 });
}

export async function applyChangeRequestWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  deps: { readonly store?: ChangeRequestsTable; readonly edits?: Pick<FactEditsTable, "listBySlug"> } = {},
): Promise<Response> {
  const form = await req.formData();
  const slug = String(form.get("slug") ?? "");
  const id = String(form.get("id") ?? "");
  const status = String(form.get("status") ?? "");
  const cookie = await opsSessionCookieValue();
  if (!isSameOrigin(req) || !cookie || !verifyOpsCsrf(cookie, form.get("csrf"))) return changeRequestRefusal();
  if (!validChangeRequestId(id) || !isChangeRequestStatus(status) || status === "received") return changeRequestRefusal();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug)) return changeRequestRefusal();
  // Issue #99: Mark done may name the fact edit that closed the request. The
  // edit must be this tenant's and name this request; the store holds set-once.
  const rawEdit = String(form.get("editId") ?? "");
  let editId: string | null = null;
  if (rawEdit !== "") {
    if (status !== "done" || !validChangeRequestId(rawEdit)) return changeRequestRefusal();
    let edits: FactEditRow[];
    try {
      edits = await (deps.edits ?? factEditStore()).listBySlug(slug);
    } catch {
      return changeRequestRefusal();
    }
    if (!edits.some((e) => e.id === rawEdit && e.changeRequestId === id)) return changeRequestRefusal();
    editId = rawEdit;
  }

  let changed: boolean;
  try {
    changed = await (deps.store ?? changeRequestStore()).updateStatus(slug, id, status as ChangeRequestStatus, new Date(), editId);
  } catch {
    return changeRequestRefusal();
  }
  if (!changed) return changeRequestRefusal();
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: "change_request.status",
    target: slug,
    detail: editId === null ? { id, status } : { id, status, editId },
  });
  return Response.redirect(new URL(withAuditFlag("/ops/change-requests", audited), req.url), 303);
}
