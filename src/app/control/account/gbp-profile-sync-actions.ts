"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { appProfilePanelDeps } from "@/app/_lib/gbp/profile-panel-wiring";
import { approveOwnerProfileSync } from "@/app/_lib/gbp/profile-panel";

/**
 * Issue #64, slice 64-A: the owner's approve click on /account. The tenant is
 * the signed-in session's; the form carries only the plan id, and the engine
 * writes only when a fresh plan still has that exact id. Refused while
 * `GBP_ENABLED` is false, before anything is read.
 */
export async function gbpProfileApproveAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  const planId = String(formData.get("planId") ?? "");
  const connectionId = String(formData.get("connectionId") ?? "");
  const outcome = await approveOwnerProfileSync(session.slug, planId, connectionId, appProfilePanelDeps()).catch(() => "unavailable" as const);
  // Only "plan_changed" has an approved line; every other outcome re-renders the panel as it now is.
  redirect((outcome === "plan_changed" ? "/account?gbp_sync=moved#gbp-sync" : "/account?tab=site#gbp-sync") as Parameters<typeof redirect>[0]);
}
