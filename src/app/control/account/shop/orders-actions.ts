"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { markOrder } from "@/app/_lib/shop/orders";
import { appOrderStore, appSettingsStore } from "@/app/_lib/shop/orders-wiring";
import { chooseTax, deliveryDraftFromForm, saveDelivery } from "@/app/_lib/shop/settings";
import { isOrderError, isOrderId } from "@/lib/providers/db/shop-orders";

/**
 * The owner's checkout settings and order marks (issue #177). "use server":
 * form posts from /account/shop/settings and /account/shop/orders. The
 * tenant is the signed-in session's slug, never a form field, so an owner
 * can only change their own store. Refuses before any read while
 * SHOP_ENABLED is off.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function taxChoiceAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!shopEnabled()) redirect(to("/account"));
  const result = await chooseTax(session.slug, formData.get("tax"), { by: session.accountId, at: new Date() }, { store: appSettingsStore() });
  redirect(to(`/account/shop/settings?settings=${result.ok ? "tax_saved" : result.reason}`));
}

export async function deliveryAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!shopEnabled()) redirect(to("/account"));
  let draft;
  try {
    draft = deliveryDraftFromForm(formData);
  } catch (error) {
    if (isOrderError(error)) redirect(to(`/account/shop/settings?settings=${error.problem}`));
    throw error;
  }
  const result = await saveDelivery(session.slug, draft, { by: session.accountId, at: new Date() }, { store: appSettingsStore() });
  redirect(to(`/account/shop/settings?settings=${result.ok ? "delivery_saved" : result.reason}`));
}

export async function markOrderAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!shopEnabled()) redirect(to("/account"));
  const id = formData.get("id");
  const op = formData.get("op");
  if (!isOrderId(id)) redirect(to("/account/shop/orders?order=not_found"));
  if (op !== "fulfilled" && op !== "picked_up") redirect(to(`/account/shop/orders/${id}?order=status`));
  const result = await markOrder(session.slug, id, op, { by: session.accountId, at: new Date() }, { store: appOrderStore() });
  redirect(to(`/account/shop/orders/${id}?order=${result.ok ? op : result.reason}`));
}
