"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { addOwnerPair, captionOwnerPair, moveOwnerPair, removeOwnerPair, type GalleryResult } from "@/app/_lib/owner-gallery/store";
import { galleryPhotoTables } from "@/app/_lib/owner-gallery/serve";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { GALLERY_DRAFT_FIELDS } from "./gallery";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** Back to the gallery section with the result as fixed codes, and on a refusal the owner's own entries. */
function back(result: GalleryResult, done: string, formData?: FormData): never {
  if (result.ok) redirect(publicPath(`/account?gallery=${done}#gallery`));
  const q = new URLSearchParams({ gallery: result.reason });
  if (result.reasons && result.reasons.length > 0) q.set("gallery_why", result.reasons.join(","));
  if (formData) for (const [key, name, max] of GALLERY_DRAFT_FIELDS) q.set(key, field(formData, name).slice(0, max));
  redirect(publicPath(`/account?${q.toString()}#gallery`));
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  return session;
}

async function context(slug: string) {
  const [subscription, prospect, vertical] = await Promise.all([loadSubscription(slug), loadProspect(slug), loadProspectVertical(slug)]);
  if (!prospect) redirect(publicPath("/account?gallery=unavailable#gallery"));
  return { subscription, facts: prospect.facts, packId: isPackId(vertical) ? vertical : null };
}

/** Issue #66: the owner pairs a before and an after and captions them. Every rule is checked here, on the server. */
export async function addPairAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const { subscription, facts, packId } = await context(session.slug);
  const result = await addOwnerPair(
    session.slug,
    subscription,
    { beforeMediaId: field(formData, "before"), afterMediaId: field(formData, "after"), caption: field(formData, "caption"), setBy: session.accountId },
    { facts, packId, tables: galleryPhotoTables() },
  );
  back(result, "added", formData);
}

export async function captionPairAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const { subscription, facts, packId } = await context(session.slug);
  const result = await captionOwnerPair(
    session.slug,
    subscription,
    { id: field(formData, "id"), caption: field(formData, "caption"), setBy: session.accountId },
    { facts, packId, tables: galleryPhotoTables() },
  );
  back(result, "captioned");
}

export async function movePairAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  const direction = field(formData, "direction") === "down" ? "down" : "up";
  back(await moveOwnerPair(session.slug, subscription, { id: field(formData, "id"), direction, setBy: session.accountId }, {}), "moved");
}

/** Taking a pair off is allowed on any plan. The photos stay approved and kept. */
export async function removePairAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  back(await removeOwnerPair(session.slug, field(formData, "id")), "removed");
}
