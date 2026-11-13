"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { dayIn, offerBannerAvailable, saveOwnerOffer, siteOfferStore } from "@/app/_lib/site-offers/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { onOfferSaved } from "@/app/_lib/social/triggers";
import { OFFER_DRAFT_FIELDS } from "./offer-banner";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

/** Issue #67: the owner sets their offer banner. Every rule is checked here, on the server. */
export async function saveOfferAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const [subscription, prospect, vertical] = await Promise.all([
    loadSubscription(session.slug),
    loadProspect(session.slug),
    loadProspectVertical(session.slug),
  ]);
  if (!prospect) redirect(publicPath("/account?offer=unavailable#offer"));
  const now = new Date();
  const result = await saveOwnerOffer(
    session.slug,
    subscription,
    {
      offerText: String(formData.get("offerText") ?? ""),
      price: String(formData.get("price") ?? ""),
      terms: String(formData.get("terms") ?? ""),
      startsOn: String(formData.get("startsOn") ?? ""),
      endsOn: String(formData.get("endsOn") ?? ""),
      setBy: session.accountId,
    },
    {
      facts: prospect.facts,
      ...(isPackId(vertical) ? { packId: vertical } : {}),
      today: dayIn(ownerTimeZone(prospect.facts.region), now),
      now,
    },
  );
  if (!result.ok) {
    const back = new URLSearchParams({ offer: result.reason });
    if (result.reasons && result.reasons.length > 0) back.set("offer_why", result.reasons.join(","));
    // The owner's own entries come back to the form, so a refusal costs no retyping.
    for (const [key, field, max] of OFFER_DRAFT_FIELDS) back.set(key, String(formData.get(field) ?? "").slice(0, max));
    redirect(publicPath(`/account?${back.toString()}#offer`));
  }
  // Issue #180: a new or changed offer gets a draft social post per connected account. Never fails the save.
  await onOfferSaved(session.slug, result.row);
  redirect(publicPath("/account?offer=saved#offer"));
}

/** The owner takes their offer down before its end date. */
export async function removeOfferAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const subscription = await loadSubscription(session.slug);
  // A plan without the banner may still remove a stored offer: taking one down is always allowed.
  if (!offerBannerAvailable(subscription) && (await siteOfferStore().get(session.slug)) === null) {
    redirect(publicPath("/account?offer=unavailable#offer"));
  }
  await siteOfferStore().remove(session.slug);
  redirect(publicPath("/account?offer=removed#offer"));
}
