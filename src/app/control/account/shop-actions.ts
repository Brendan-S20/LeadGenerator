"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { originFromHeaders } from "@/app/_lib/origin";
import { startConnect } from "@/app/_lib/shop/connect";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { appConnectProvider, appConnectStore } from "@/app/_lib/shop/wiring";

/**
 * Connect Stripe, from the owner's own /account (issue #174). "use server":
 * a form post. The tenant is the signed-in session's, never a form field, so
 * an owner can only start onboarding for their own business. Refuses before
 * any read while SHOP_ENABLED is off.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function connectStripeAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!shopEnabled()) redirect(to("/account"));
  let target: string;
  try {
    const outcome = await startConnect(session.slug, { store: appConnectStore(), provider: appConnectProvider(), origin: originFromHeaders(await headers()) });
    target = outcome.ok ? outcome.url : `/account?shop=${outcome.reason === "disabled" ? "unavailable" : outcome.reason}#shop`;
  } catch {
    target = "/account?shop=failed#shop";
  }
  redirect(to(target));
}
