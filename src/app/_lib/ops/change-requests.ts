import type { NextRequest } from "next/server";
import type { ResolvedOpsSession } from "./accounts-db";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { businessDayDueDate, changeRequestUrgency, type ChangeRequestUrgency } from "@/app/_lib/change-requests/allowance";
import type { TierId } from "@/lib/providers/billing";
import { loadSubscription } from "@/app/_lib/billing/store";
import { opsSessionCookieValue } from "./write-session";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { recordOpsAudit, withAuditFlag } from "./write-audit";
import type { ChangeRequestRow, ChangeRequestStatus, ChangeRequestsTable } from "@/lib/providers/db";
import { isChangeRequestStatus, validChangeRequestId } from "@/lib/providers/db/change-requests";

export interface OpsChangeRequestRow {
  readonly request: ChangeRequestRow;
  readonly tier: TierId;
  readonly dueAt: string;
  readonly urgency: ChangeRequestUrgency;
}

export interface OpsChangeRequestDeps {
  readonly now?: Date;
  readonly store?: Pick<ChangeRequestsTable, "listForOpsOpen">;
  /** The tenant's current tier, or null without one. Defaults to the subscription store. */
  readonly tierFor?: (slug: string) => Promise<TierId | null>;
}

/**
 * Every open request with its due date and urgency, soonest due first (issue
 * #63). The due date counts business days from the received instant at the
 * tenant's current tier; a tenant with no tier is held to Foundation's five.
 */
export async function listOpenChangeRequests(deps: OpsChangeRequestDeps = {}): Promise<OpsChangeRequestRow[]> {
  const now = deps.now ?? new Date();
  const tierFor = deps.tierFor ?? (async (slug: string) => (await loadSubscription(slug)).tier ?? null);
  const rows = await (deps.store ?? changeRequestStore()).listForOpsOpen();
  const out = await Promise.all(
    rows.map(async (request): Promise<OpsChangeRequestRow> => {
      const tier = (await tierFor(request.slug)) ?? "foundation";
      const due = businessDayDueDate(new Date(request.requestedAt), tier);
      return { request, tier, dueAt: due.toISOString(), urgency: changeRequestUrgency(due, now) };
    }),
  );
  return out.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.request.requestedAt.localeCompare(b.request.requestedAt));
}

export function changeRequestRefusal(): Response {
  return new Response("Change request action refused.", { status: 400 });
}

export async function applyChangeRequestWrite(req: NextRequest, gate: ResolvedOpsSession): Promise<Response> {
  const form = await req.formData();
  const slug = String(form.get("slug") ?? "");
  const id = String(form.get("id") ?? "");
  const status = String(form.get("status") ?? "");
  const cookie = await opsSessionCookieValue();
  if (!isSameOrigin(req) || !cookie || !verifyOpsCsrf(cookie, form.get("csrf"))) return changeRequestRefusal();
  if (!validChangeRequestId(id) || !isChangeRequestStatus(status) || status === "received") return changeRequestRefusal();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug)) return changeRequestRefusal();

  const changed = await changeRequestStore().updateStatus(slug, id, status as ChangeRequestStatus, new Date());
  if (!changed) return changeRequestRefusal();
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: "change_request.status",
    target: slug,
    detail: { id, status },
  });
  return Response.redirect(new URL(withAuditFlag("/ops/change-requests", audited), req.url), 303);
}
