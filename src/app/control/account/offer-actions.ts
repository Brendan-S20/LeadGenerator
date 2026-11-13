"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { dayIn, offerBannerAvailable, saveOwnerOffer, siteOfferStore } from "@/app/_lib/site-offers/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { onOfferSaved } from "@/app/_lib/social/triggers";
import { missingOfferAttestation } from "@/lib/pipeline/offer-banner";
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
  const back = (reason: string, reasons?: readonly string[]): never => {
    const q = new URLSearchParams({ offer: reason });
    if (reasons && reasons.length > 0) q.set("offer_why", reasons.join(","));
    // The owner's own entries come back to the form, so a refusal costs no retyping.
    for (const [key, field, max] of OFFER_DRAFT_FIELDS) q.set(key, String(formData.get(field) ?? "").slice(0, max));
    redirect(publicPath(`/account?${q.toString()}#offer`));
  };
  const offerText = String(formData.get("offerText") ?? "");
  const price = String(formData.get("price") ?? "");
  // Ruling 2026-11-12 (#196): the owner attests on every save, and to the regular price behind any amount off.
  // Checked here on the server, never stored: set_by and updated_at record who saved and when.
  const missing = missingOfferAttestation(
    { offerText, price, terms: String(formData.get("terms") ?? "") },
    { attest: formData.get("attest") === "yes", attestOff: formData.get("attestOff") === "yes" },
  );
  if (missing) back(missing);
  const now = new Date();
  const result = await saveOwnerOffer(
    session.slug,
    subscription,
    {
      offerText,
      price,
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
  if (!result.ok) back(result.reason, result.reasons);
  // Issue #180: a new or changed offer gets a draft social post per connected account. Never fails the save.
  if (result.ok) await onOfferSaved(session.slug, result.row);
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
