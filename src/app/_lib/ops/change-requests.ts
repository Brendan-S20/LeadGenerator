import type { NextRequest } from "next/server";
import type { ResolvedOpsSession } from "./accounts-db";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { opsSessionCookieValue } from "./write-session";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { recordOpsAudit, withAuditFlag } from "./write-audit";
import type { ChangeRequestStatus } from "@/lib/providers/db";
import { isChangeRequestStatus, validChangeRequestId } from "@/lib/providers/db/change-requests";

export { listOpenChangeRequests, type OpenChangeRequestDeps, type OpsChangeRequestRow } from "./change-request-queue";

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
