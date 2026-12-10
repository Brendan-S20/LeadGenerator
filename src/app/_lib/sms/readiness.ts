import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsStore } from "@/lib/providers/db/sms";
import { smsAllows } from "./gate";
import type { SmsTenant } from "./send";

/**
 * Issue #12 (12-A): "is this client's sender ready?" Read-only. It reads our own
 * database only: no Twilio call, no purchase, no registration, no text. A client is ready
 * only when every piece exists and is approved, and the answer names the FIRST missing
 * piece, in the order a client goes live. Any read that throws is `unknown`, which is not
 * ready: it fails closed.
 *
 *   plan          Growth or Command, active or past due, flags on
 *   account       a texting account for the client, not closed
 *   subaccount    its Twilio subaccount is created
 *   registration  its brand and campaign are approved (registration_status approved)
 *   template      the owner's text-back wording is approved
 *   number        an active site number that lives in that subaccount
 */
export type ReadinessGap = "plan" | "account" | "subaccount" | "registration" | "template" | "number" | "unknown";

export type SenderReadiness = { readonly ready: true } | { readonly ready: false; readonly missing: ReadinessGap };

export async function senderReadiness(
  tenant: Pick<SmsTenant, "slug" | "subscription">,
  deps: { readonly sms: Pick<SmsStore, "account">; readonly calls: Pick<CallTrackingStore, "activeNumber">; readonly live: boolean; readonly allows?: typeof smsAllows },
): Promise<SenderReadiness> {
  try {
    if (!(deps.allows ?? smsAllows)(tenant.subscription, deps.live)) return { ready: false, missing: "plan" };
    const account = await deps.sms.account(tenant.slug);
    if (!account || account.closedAt !== null) return { ready: false, missing: "account" };
    if (account.subaccountSid === null) return { ready: false, missing: "subaccount" };
    if (account.registrationStatus !== "approved") return { ready: false, missing: "registration" };
    if (account.textBackTemplate === null || account.templateApprovedAt === null) return { ready: false, missing: "template" };
    const number = await deps.calls.activeNumber(tenant.slug, "site");
    if (!number || number.providerAccount !== account.subaccountSid) return { ready: false, missing: "number" };
    return { ready: true };
  } catch {
    return { ready: false, missing: "unknown" };
  }
}
