"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { turnOffPermission } from "@/app/_lib/gbp/permission-off";
import { appPermissionOnDeps, turnOnPermission } from "@/app/_lib/gbp/permission-on";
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

/**
 * Issue #64: turns one permission back on, as a new consent. Tenant and actor
 * are the signed-in session's; the form carries which permission and the tick.
 * A connection that is gone goes to the connect section, the reconnect path.
 */
export async function gbpPermissionOnAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  const permission = String(formData.get("permission") ?? "");
  const outcome = await turnOnPermission(
    { slug: session.slug, grantedBy: `owner:${session.accountId}`, permission, agreed: formData.get("agree") === "yes" },
    appPermissionOnDeps(appGbpStore()),
  ).catch(() => "unavailable" as const);
  if (outcome === "not_connected") redirect("/account?tab=site#gbp" as Parameters<typeof redirect>[0]);
  // The box is `required` in the browser; a post without it just shows the form again.
  // A health practice is never offered reviews, so a post for them gets no message.
  const result = outcome === "on" ? permission : outcome === "disabled" || outcome === "unticked" || outcome === "health" ? null : "failed";
  redirect(`/account?tab=site${result ? `&gbp_on=${result}` : ""}#gbp-turn-on` as Parameters<typeof redirect>[0]);
}
