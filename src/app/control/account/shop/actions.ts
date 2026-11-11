"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { applyCatalogOp, catalogPath, isCatalogOp } from "@/app/_lib/shop/catalog-dispatch";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { appCatalogPhotos, appCatalogStore } from "@/app/_lib/shop/catalog-wiring";

/**
 * The owner's product editor writes (issue #175). "use server": form posts
 * from /account/shop. The tenant is the signed-in session's slug, never a
 * form field, so an owner can only change their own catalog. Refuses before
 * any read while SHOP_ENABLED is off.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function catalogAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!shopEnabled()) redirect(to("/account"));
  const op = formData.get("op");
  if (!isCatalogOp(op)) redirect(to("/account/shop"));
  const outcome = await applyCatalogOp(session.slug, op, formData, session.accountId, { store: appCatalogStore(), photos: appCatalogPhotos() });
  redirect(to(catalogPath("/account/shop", outcome)));
}
