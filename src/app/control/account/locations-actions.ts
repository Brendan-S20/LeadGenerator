"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { LOCATIONS_LIVE } from "@/app/_lib/locations/flag";
import { saveMainProfileId, saveSecondLocation, type LocationsMessageCode } from "@/app/_lib/locations/owner";
import { loadProspect } from "@/app/_lib/sites/store";

/**
 * Issue #71: the owner's location actions. The flag is checked first, before
 * the session, the plan or the store is read; `owner.ts` checks every rule
 * again. Nothing here passes a test override.
 */

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

function back(code: LocationsMessageCode): never {
  redirect(publicPath(`/account?locations=${code}#locations`));
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  return session;
}

export async function saveSecondLocationAction(formData: FormData): Promise<void> {
  if (!LOCATIONS_LIVE) back("off");
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  const facts = (await loadProspect(session.slug))?.facts;
  back(
    await saveSecondLocation(session.slug, subscription, facts, {
      displayName: field(formData, "name"),
      city: field(formData, "city"),
      region: field(formData, "region"),
      phone: field(formData, "phone"),
      gbpLocationId: field(formData, "gbp"),
      userId: session.accountId,
    }),
  );
}

export async function saveMainProfileAction(formData: FormData): Promise<void> {
  if (!LOCATIONS_LIVE) back("off");
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  const facts = (await loadProspect(session.slug))?.facts;
  back(await saveMainProfileId(session.slug, subscription, facts, { gbpLocationId: field(formData, "gbp"), userId: session.accountId }));
}
