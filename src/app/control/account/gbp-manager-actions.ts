"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "@/app/_lib/gbp/consent";
import { disconnectManager, recordInviteSent } from "@/app/_lib/gbp/manager";
import { appGbpStore } from "@/app/_lib/gbp/wiring";

/**
 * The Business Profile manager steps on /account (finding 4 on PR #147).
 * "use server": these are form posts from the owner's own account page.
 * Every rule is checked again in `manager.ts`: the flag, the draft consent
 * wording, one open invitation per tenant. Neither action calls Google while
 * `GBP_ENABLED` is false; disconnect stays available (INV-5).
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function gbpInviteSentAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const ticked = formData.getAll("class").map(String);
  const classes = GBP_CONNECT_CLASSES.filter((c): c is GbpConnectClass => ticked.includes(c));
  const store = appGbpStore();
  const outcome = store
    ? await recordInviteSent({ tenantSlug: session.slug, invitedBy: `owner:${session.accountId}`, classes }, { store }).then((r) => (r.ok ? "sent" : r.reason))
    : "unavailable";
  redirect(to(`/account?gbp=${outcome}#gbp`));
}

export async function gbpDisconnectAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const store = appGbpStore();
  const outcome = store ? await disconnectManager(session.slug, { store }).then((r) => (r.ok ? "removed" : r.reason)) : "not_connected";
  redirect(to(`/account?gbp=${outcome}#gbp`));
}
