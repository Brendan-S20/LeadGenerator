"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { decideDriftForOwner } from "@/app/_lib/gbp/drift-owner";
import { appDriftDecideDeps } from "@/app/_lib/gbp/drift-wiring";

/**
 * Issue #64, slice 64-B: the owner's decision on a drift item ("Google or you
 * changed this; change it back to what you confirmed?"). The tenant is the
 * signed-in session's; the form carries only the item id and which button.
 * Both acts answer `disabled` before they read anything while `GBP_ENABLED` is
 * false. Approve writes only through `syncProfile` with the item's own plan id.
 */
export async function gbpDriftDecideAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  await decideDriftForOwner(session.slug, String(formData.get("itemId") ?? ""), String(formData.get("decision") ?? ""), appDriftDecideDeps).catch(() => undefined);
  redirect("/account?tab=site#gbp-sync" as Parameters<typeof redirect>[0]);
}
