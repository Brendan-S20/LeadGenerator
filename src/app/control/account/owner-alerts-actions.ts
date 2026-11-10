"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { provisionSiteNumber } from "@/app/_lib/call-tracking/owner";
import { callTrackingStore, telephony, webhookOrigin } from "@/app/_lib/call-tracking/wiring";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { optInOwnerAlerts, optOutOwnerAlerts, turnInstantReplyOff, turnInstantReplyOn } from "@/app/_lib/growth-sms/owner";
import { growthSmsDeps } from "@/app/_lib/growth-sms/wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";

/**
 * Issue #68: the owner turns text alerts on or off, and a Growth owner gets
 * the plan's one tracking number. Every rule is checked again on the server:
 * the flag, the plan, the unticked box, the number's shape.
 */

function to(outcome: string): never {
  redirect(`/account?alerts=${outcome}#alerts` as Parameters<typeof redirect>[0]);
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  return session;
}

/** The first hop of x-forwarded-for, as Vercel sets it. Stored beside the consent; never logged. */
async function requestIp(): Promise<string | null> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "";
  return ip.length > 0 && ip.length <= 64 && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

export async function alertsOnAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const [subscription, prospect] = await Promise.all([loadSubscription(session.slug), loadProspect(session.slug)]);
  to(
    await optInOwnerAlerts(
      session.slug,
      subscription,
      {
        mobile: String(formData.get("mobile") ?? ""),
        agreed: formData.get("agree") === "yes",
        businessName: prospect?.facts.displayName ?? session.slug,
        timeZone: ownerTimeZone(prospect?.facts.region),
        by: `owner:${session.accountId}`,
        ip: await requestIp(),
      },
      growthSmsDeps(),
    ),
  );
}

export async function alertsOffAction(): Promise<void> {
  const session = await signedIn();
  to(await optOutOwnerAlerts(session.slug, { by: `owner:${session.accountId}` }, growthSmsDeps()));
}

export async function growthNumberAction(): Promise<void> {
  const session = await signedIn();
  const [subscription, prospect] = await Promise.all([loadSubscription(session.slug), loadProspect(session.slug)]);
  if (subscription.tier !== "growth") to("failed");
  const outcome = await provisionSiteNumber(session.slug, subscription, { phone: prospect?.facts.phone ?? null }, {
    store: callTrackingStore(),
    telephony: telephony(),
    origin: webhookOrigin(),
    growthLive: GROWTH_SMS_ALERTS_LIVE,
  });
  to(outcome === "off" ? "failed" : outcome);
}

export async function replyOnAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const [subscription, prospect, number] = await Promise.all([
    loadSubscription(session.slug),
    loadProspect(session.slug),
    callTrackingStore().activeNumber(session.slug, "site").catch(() => null),
  ]);
  to(
    await turnInstantReplyOn(
      session.slug,
      subscription,
      {
        agreed: formData.get("agree") === "yes",
        businessName: prospect?.facts.displayName ?? session.slug,
        trackingE164: number?.e164 ?? null,
        by: `owner:${session.accountId}`,
        ip: await requestIp(),
      },
      growthSmsDeps(),
    ),
  );
}

export async function replyOffAction(): Promise<void> {
  const session = await signedIn();
  to(await turnInstantReplyOff(session.slug, { by: `owner:${session.accountId}` }, growthSmsDeps()));
}
