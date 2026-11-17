"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { loadProspect } from "@/app/_lib/sites/store";
import { submitTakedown, takedownStore, type TakedownSubmit } from "@/app/_lib/takedown/store";

export type TakedownState = { status: "idle" } | Exclude<TakedownSubmit, { status: "sent" }>;

function clientKey(h: Headers): string {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = h.get("x-real-ip")?.trim();
  return (forwarded || real || "unknown").slice(0, 64);
}

/**
 * The removal request form's action (issue #98, item 5). Answers "sent" for
 * an unknown slug too, so the form cannot be used to learn which businesses
 * we hold. Redirects on success, so a reload never posts again.
 */
export async function submitTakedownAction(slug: string, _prev: TakedownState, form: FormData): Promise<TakedownState> {
  const result = await submitTakedown(slug, form, {
    store: takedownStore,
    throttle: (rules) => takeSlots(rules),
    client: clientKey(await headers()),
    known: async (s) => (await loadProspect(s)) !== null,
  });
  if (result.status !== "sent") return result;
  // Issue #257: the thank-you follows the scope the visitor chose, never whether the slug or photo was found.
  const sent = result.scope === "site" ? "1" : result.scope;
  redirect(`/takedown/${slug}?sent=${sent}` as Parameters<typeof redirect>[0]);
}
