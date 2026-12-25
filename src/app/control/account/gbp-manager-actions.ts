"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "@/app/_lib/gbp/consent";
import { disconnectManager, recordOwnerInvite } from "@/app/_lib/gbp/manager";
import { appGbpStore } from "@/app/_lib/gbp/wiring";
import { savedLocationName } from "@/app/_lib/locations/owner";

/**
 * The Business Profile manager steps on /account (finding 4 on PR #147).
 * "use server": these are form posts from the owner's own account page.
 * Every rule is checked again in `manager.ts`: the flag, the plan, the draft
 * consent wording, one open invitation per location. Neither action calls Google while
 * `GBP_ENABLED` is false; disconnect stays available (INV-5). The form says
 * which location (issue #474); only 1 and 2 exist here. Inviting for location
 * 2 needs LOCATIONS_LIVE and a saved location 2; removing it needs neither.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/** The form's `location`: absent is location 1; anything but 1 or 2 is null. */
function locationOf(formData: FormData): 1 | 2 | null {
  const value = formData.get("location");
  return value === null || value === "1" ? 1 : value === "2" ? 2 : null;
}

const back = (outcome: string, location: 1 | 2 | null) => to(location === 2 ? `/account?gbp=${outcome}&gbp_location=2#gbp-2` : `/account?gbp=${outcome}#gbp`);

export async function gbpInviteSentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const location = locationOf(formData);
  const ticked = formData.getAll("class").map(String);
  const classes = GBP_CONNECT_CLASSES.filter((c): c is GbpConnectClass => ticked.includes(c));
  const store = appGbpStore();
  let outcome = "unavailable";
  if (store && location !== null && (location === 1 || (await savedLocationName(session.slug, 2)) !== null)) {
    const r = await recordOwnerInvite({ tenantSlug: session.slug, invitedBy: `owner:${session.accountId}`, classes, locationPosition: location }, { store, planOf: (slug) => loadSubscription(slug) });
    outcome = r.ok ? "sent" : r.reason;
  }
  redirect(back(outcome, location));
}

export async function gbpDisconnectAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const location = locationOf(formData);
  const store = appGbpStore();
  const outcome = store && location !== null ? await disconnectManager(session.slug, { store, byOwner: true }, location).then((r) => (r.ok ? "removed" : r.reason)) : "not_connected";
  redirect(back(outcome, location));
}
