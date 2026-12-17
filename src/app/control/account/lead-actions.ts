"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { deleteOwnerRequest, ownerRequestsVisible, setOwnerNotRequest } from "@/app/_lib/leads/owner";

/**
 * The owner's request controls (compliance ll2 condition 5, INV-27). Each acts
 * on the signed-in owner's own tenant only: the slug comes from the session,
 * never the form, and the store refuses an id that is not that tenant's. Both
 * refuse unless the list is visible (the switch on, LL2-S1, and a published
 * site), so a crafted post does nothing while lead capture is off.
 */

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

async function ownerSlugAndId(formData: FormData): Promise<{ slug: string; id: string } | null> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const id = String(formData.get("id") ?? "");
  if (!ID.test(id)) return null;
  if (!ownerRequestsVisible(await loadSubscription(session.slug))) return null;
  return { slug: session.slug, id };
}

/** Delete one request. Real deletion: the row is gone. */
export async function deleteLeadAction(formData: FormData): Promise<void> {
  const target = await ownerSlugAndId(formData);
  if (target) await deleteOwnerRequest(target.slug, target.id);
  redirect(publicPath("/account?tab=requests#lead-requests-h"));
}

/** Mark one request not a request (it leaves the count), or clear the mark. */
export async function notRequestLeadAction(formData: FormData): Promise<void> {
  const target = await ownerSlugAndId(formData);
  if (target) await setOwnerNotRequest(target.slug, target.id, String(formData.get("notRequest") ?? "") === "1");
  redirect(publicPath("/account?tab=requests#lead-requests-h"));
}
