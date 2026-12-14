import { displayPhone } from "@/app/_lib/call-tracking/log";
import { dayIn } from "@/app/_lib/site-offers/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { REQUEST_TRIGGERS, type AlertSkipReason, type AlertTrigger, type OwnerAlertLogRow, type OwnerAlertSetting } from "@/lib/providers/db/growth-sms";
import type { CallRow } from "@/lib/providers/db/call-tracking";
import { isE164 } from "@/lib/providers/telephony";
import { GROWTH_ALLOWANCE } from "./allowance";
import { formAlertText, inboundTextAlertText, missedCallAlertText, ownerConfirmationText } from "./copy";
import { nowOf, type GrowthSmsDeps } from "./deps";
import { growthSmsAllows } from "./gate";
import { applyUnsavedStop } from "./unsaved-stop";

/**
 * Issue #68: the owner alert. One text to the owner's registered mobile for
 * each new request, on CustomerReady's own campaign (the HoundStackISV
 * primary brand). The triggers, and only these:
 *
 *   missed_call   a call to the tracking number not answered, busy, or sent
 *                 to voicemail (`alertOnMissedCall`, from the call webhooks)
 *   inbound_text  a new text from a number with no open conversation
 *                 (`alertOnInboundText`, called by #12's inbox)
 *   form          a quote form request, only while LEAD_CAPTURE_LIVE is on
 *                 (`alertOnFormRequest`)
 *
 * Answered calls and /start submissions are not triggers and have no entry
 * point here.
 *
 * Rules, in order: the flag and the plan; one row per trigger and ref
 * (claimed `pending` first, so the dial and machine-detection callbacks for
 * one call never both send); the owner opted in; a missed call from a number
 * that triggered a sent alert in the last 24 hours triggers none (texts are
 * not held back by it); at most 20 alerts in the
 * business's local day; and the CustomerReady campaign is approved. Every
 * outcome but `off` and `duplicate` is a row in `owner_alert_log`.
 *
 * An error before the send settles the claim as `failed`, so an alert that
 * never went out holds back no later one.
 *
 * Owner alerts never count toward the plan's included texts.
 */

export type AlertOutcome =
  | { readonly kind: "off" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "settled"; readonly row: OwnerAlertLogRow };

const DAY_MS = 24 * 60 * 60 * 1000;
const MISSED_STATUSES: ReadonlySet<CallRow["status"]> = new Set(["missed", "voicemail"]);

/** "2:05 PM" in the business's time zone. */
export function alertTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
}

/**
 * The business name goes into a text to the owner, so it is cleaned first (#68): control characters and line
 * breaks become a space, runs of spaces collapse, and it is cut to 60 characters so the alert stays within two
 * segments. A name with nothing left falls back to "your business". The wording around it is unchanged.
 */
export function alertBusinessName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  return clean === "" ? "your business" : Array.from(clean).slice(0, 60).join("").trim();
}

/** In-flight and sent request alerts, the ones that count toward the cap and the 24 hour rule. */
function counts(row: OwnerAlertLogRow): boolean {
  return (row.status === "sent" || row.status === "pending") && REQUEST_TRIGGERS.includes(row.trigger);
}

export async function alertOwner(
  slug: string,
  input: { readonly trigger: Exclude<AlertTrigger, "opt_in_confirmation">; readonly ref: string; readonly caller: string | null },
  deps: GrowthSmsDeps,
): Promise<AlertOutcome> {
  if (!deps.live) return { kind: "off" };
  if (input.trigger === "form" && deps.leadCaptureLive !== true) return { kind: "off" };
  const tenant = await deps.tenant(slug);
  if (!tenant || !growthSmsAllows(tenant.plan, deps.live)) return { kind: "off" };
  const at = nowOf(deps);
  const localDay = dayIn(tenant.timeZone, at);
  const caller = isE164(input.caller) ? input.caller : null;
  const claim = await deps.store.claimAlert(slug, { trigger: input.trigger, triggerRef: input.ref, caller, localDay, at });
  if (claim.duplicate) return { kind: "duplicate" };
  const self = claim.row;
  // A claim left `pending` counts as a sent alert, so settle it if anything here fails. The write may
  // fail for the same reason the step did; then the first error is still the one thrown.
  const settledOnError = async <T>(step: Promise<T>): Promise<T> => {
    try {
      return await step;
    } catch (e) {
      await deps.store.finishAlert(slug, self.id, { status: "failed", consentGrantId: null }).catch(() => undefined);
      throw e;
    }
  };
  const skip = async (skipReason: AlertSkipReason): Promise<AlertOutcome> => ({
    kind: "settled",
    row: await deps.store.finishAlert(slug, self.id, { status: "skipped", skipReason }),
  });

  const setting = await settledOnError(deps.store.settings(slug));
  if (!setting || !setting.enabled || setting.consentGrantId === null) return skip("not_opted_in");
  // A STOP that could not be saved when it came is applied before anything is sent.
  const stopped = await applyUnsavedStop(setting, deps).catch(async (e: unknown) => {
    await deps.store.finishAlert(slug, self.id, { status: "failed", consentGrantId: null }).catch(() => undefined);
    throw e;
  });
  if (stopped) return skip("not_opted_in");

  const others = (await settledOnError(deps.store.alerts(slug))).filter((r) => r.id !== self.id && counts(r));
  // The 24 hour rule is for calls (#68: "a call from a number that already triggered an alert"). A text is not
  // held back by it: a caller who missed, pressed 1 and then writes what they need is a new request the owner
  // must see. Texts stay bounded by "no open conversation" (#12's inbox) and the daily cap.
  if (input.trigger === "missed_call" && caller !== null && others.some((r) => r.caller === caller && at.getTime() - Date.parse(r.createdAt) < DAY_MS)) return skip("repeat_caller");
  if (others.filter((r) => r.localDay === localDay).length >= GROWTH_ALLOWANCE.ownerAlertsPerDay) return skip("daily_cap");

  const time = alertTime(at, tenant.timeZone);
  const businessName = alertBusinessName(tenant.businessName);
  const shown = caller === null ? "a withheld number" : displayPhone(caller);
  const body =
    input.trigger === "missed_call"
      ? missedCallAlertText({ businessName, caller: shown, time })
      : input.trigger === "inbound_text"
        ? inboundTextAlertText({ businessName, caller: shown, time })
        : formAlertText({ businessName, time });
  return { kind: "settled", row: await sendToOwner(slug, self.id, setting, body, deps) };
}

/**
 * The approved-campaign check and the send itself, shared with the opt-in
 * confirmation. The row is already claimed.
 * No quiet-hours check, by decision: S6 binds texts to a business's
 * customers, and an alert the owner asked for sends at any hour (Brendan,
 * Nov 12 2026 11:01 PM ET; `sms/quiet-hours-scope.test.ts`).
 */
async function sendToOwner(slug: string, rowId: string, setting: OwnerAlertSetting, body: string, deps: GrowthSmsDeps): Promise<OwnerAlertLogRow> {
  // INV-10 SG1: a sample tenant is never texted. Throws before any send.
  refuseSampleTenant(slug, "outbound");
  const grant = setting.consentGrantId;
  if (!(await deps.seam.sender.campaignApproved({ kind: "platform" }).catch(() => false)) || grant === null || !isE164(setting.mobile)) {
    return deps.store.finishAlert(slug, rowId, { status: "skipped", skipReason: grant === null ? "not_opted_in" : "campaign_not_approved" });
  }
  let sent;
  try {
    sent = await deps.seam.sender.send({ channel: { kind: "platform" }, to: setting.mobile, body });
  } catch {
    return deps.store.finishAlert(slug, rowId, { status: "failed", consentGrantId: grant });
  }
  // Outside the try: a text that went out is never recorded as failed. If this write fails the row
  // stays `pending`, which still counts toward the cap and the 24 hour rule.
  return deps.store.finishAlert(slug, rowId, { status: "sent", consentGrantId: grant, providerMessageSid: sent.messageSid });
}

/** The text sent once on opt in. Not a request alert: it does not count toward the cap. */
export async function sendOptInConfirmation(slug: string, setting: OwnerAlertSetting, businessName: string, timeZone: string, deps: GrowthSmsDeps): Promise<AlertOutcome> {
  if (!deps.live || setting.consentGrantId === null) return { kind: "off" };
  const at = nowOf(deps);
  const claim = await deps.store.claimAlert(slug, { trigger: "opt_in_confirmation", triggerRef: setting.consentGrantId, caller: null, localDay: dayIn(timeZone, at), at });
  if (claim.duplicate) return { kind: "duplicate" };
  return { kind: "settled", row: await sendToOwner(slug, claim.row.id, setting, ownerConfirmationText(alertBusinessName(businessName)), deps) };
}

/** From the call webhooks: a call that ended missed or in voicemail. Any other status is not a trigger. */
export async function alertOnMissedCall(row: CallRow, deps: GrowthSmsDeps): Promise<AlertOutcome> {
  if (!MISSED_STATUSES.has(row.status)) return { kind: "off" };
  return alertOwner(row.slug, { trigger: "missed_call", ref: row.providerCallSid, caller: row.caller }, deps);
}

/** For #12's inbox: a new inbound text from a number with no open conversation. #12 decides "no open conversation". */
export async function alertOnInboundText(slug: string, input: { readonly messageSid: string; readonly from: string }, deps: GrowthSmsDeps): Promise<AlertOutcome> {
  return alertOwner(slug, { trigger: "inbound_text", ref: input.messageSid, caller: input.from }, deps);
}

/** For the quote form, if it is ever turned back on. Off while LEAD_CAPTURE_LIVE is false. */
export async function alertOnFormRequest(slug: string, input: { readonly requestId: string }, deps: GrowthSmsDeps): Promise<AlertOutcome> {
  return alertOwner(slug, { trigger: "form", ref: input.requestId, caller: null }, deps);
}
