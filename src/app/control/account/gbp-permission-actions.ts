"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { turnOffPermission } from "@/app/_lib/gbp/permission-off";
import { appGbpStore } from "@/app/_lib/gbp/wiring";

/**
 * Issue #64: the off switch for one Google permission. The tenant is the
 * signed-in session's; the form carries only which permission. No plan check.
 */
export async function gbpPermissionOffAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  const permission = String(formData.get("permission") ?? "");
  const outcome = await turnOffPermission(session.slug, permission, { store: appGbpStore() }).catch(() => "unavailable" as const);
  const result = outcome === "off" ? permission : outcome === "unavailable" ? "failed" : null;
  redirect(`/account?tab=site${result ? `&gbp_off=${result}` : ""}#gbp-permissions` as Parameters<typeof redirect>[0]);
}
