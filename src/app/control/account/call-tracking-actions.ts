"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { provisionSiteNumber, setCallerId, turnRecordingOff, turnRecordingOn, type OwnerDeps } from "@/app/_lib/call-tracking/owner";
import { callTrackingStore, telephony, webhookOrigin } from "@/app/_lib/call-tracking/wiring";

/**
 * Issue #11: the owner gets a tracking number, chooses what their phone
 * shows, and turns recording on or off. Every rule is checked again on the
 * server in `owner.ts`: the flag, the plan, the agreement box.
 */

function to(outcome: string): never {
  redirect(`/account?calls=${outcome}#calls` as Parameters<typeof redirect>[0]);
}

function deps(): OwnerDeps {
  return { store: callTrackingStore(), telephony: telephony(), origin: webhookOrigin() };
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  return session;
}

export async function provisionNumberAction(): Promise<void> {
  const session = await signedIn();
  const [subscription, prospect] = await Promise.all([loadSubscription(session.slug), loadProspect(session.slug)]);
  to(await provisionSiteNumber(session.slug, subscription, { phone: prospect?.facts.phone ?? null }, deps()));
}

export async function callerIdAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  to(await setCallerId(session.slug, await loadSubscription(session.slug), String(formData.get("mode") ?? ""), deps()));
}

export async function recordingOnAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const [subscription, prospect] = await Promise.all([loadSubscription(session.slug), loadProspect(session.slug)]);
  to(
    await turnRecordingOn(
      session.slug,
      subscription,
      { agreed: formData.get("agree") === "yes", businessName: prospect?.facts.displayName ?? session.slug, by: `owner:${session.accountId}` },
      deps(),
    ),
  );
}

export async function recordingOffAction(): Promise<void> {
  const session = await signedIn();
  to(await turnRecordingOff(session.slug, { by: `owner:${session.accountId}` }, deps()));
}
