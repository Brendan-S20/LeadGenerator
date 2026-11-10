import { displayPhone } from "@/app/_lib/call-tracking/log";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { CallRow, CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { KeypressRow, ReplyRow, ReplySkipReason } from "@/lib/providers/db/growth-sms";
import { isE164, textable, type E164, type SmsChannel } from "@/lib/providers/telephony";
import { MISSED_CALL_PROMPT_VERSION, instantReplyText, missedCallPrompt } from "./copy";
import { nowOf, type GrowthSmsDeps } from "./deps";
import { growthSmsAllows } from "./gate";

/**
 * Issue #68: the instant reply to a missed caller. After the forward goes
 * unanswered the caller hears one prompt; pressing 1 is the opt in, and the
 * caller gets exactly one text from the tracking number, under the
 * business's own name, on the client's own campaign in its own subaccount.
 * No follow-up unless the customer replies (and replies are #12's inbox).
 *
 * Nothing is offered or sent unless the owner turned the reply on in
 * /account: a live `sms_instant_reply` grant (INV-1, the reply speaks in the
 * business's name). Nor to: a withheld caller, a number on the
 * business's suppression list, a business whose own 10DLC campaign is not
 * approved, or (at send time, by carrier lookup) a landline. The keypress is
 * recorded whatever key was pressed, with the caller, the time and the
 * prompt's version; only "1" is consent.
 *
 * #12's quiet hours do not apply: the customer called a moment ago.
 */

function clientChannel(number: TrackingNumberRow): SmsChannel {
  return { kind: "client", slug: number.slug, account: number.providerAccount, from: number.e164 as E164 };
}

/**
 * The words to play after a missed forward, or null to play nothing. Only a
 * plain miss (no answer, busy, failed): a voicemail caller has already left a
 * message, and a caller who hung up cannot hear a prompt.
 */
export async function missedCallPromptFor(row: CallRow, number: TrackingNumberRow, deps: GrowthSmsDeps): Promise<string | null> {
  if (!deps.live || row.status !== "missed" || row.dialStatus === "canceled") return null;
  if (!isE164(row.caller) || row.slug !== number.slug || row.trackingNumberId !== number.id) return null;
  try {
    const tenant = await deps.tenant(row.slug);
    if (!tenant || !growthSmsAllows(tenant.plan, deps.live)) return null;
    if ((await liveReplyGrant(row.slug, deps)) === null) return null;
    if (!(await deps.seam.sender.campaignApproved(clientChannel(number)))) return null;
    if (await deps.seam.isSuppressed(row.slug, row.caller)) return null;
    return missedCallPrompt(tenant.businessName);
  } catch {
    return null;
  }
}

/** The owner's live `sms_instant_reply` grant id, or null. */
async function liveReplyGrant(slug: string, deps: GrowthSmsDeps): Promise<string | null> {
  const setting = await deps.store.instantReply(slug);
  if (!setting || !setting.enabled || setting.consentGrantId === null) return null;
  const grant = (await deps.store.grants(slug)).find((g) => g.id === setting.consentGrantId);
  return grant && grant.class === "sms_instant_reply" && grant.revokedAt === null ? grant.id : null;
}

export type KeypressOutcome =
  | { readonly kind: "off" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "recorded"; readonly keypress: KeypressRow; readonly reply: ReplyRow };

/** From the gather webhook. `number` is the tracking number the call was placed to. */
export async function handleKeypress(
  input: { readonly number: TrackingNumberRow; readonly callSid: string; readonly digits: string },
  deps: GrowthSmsDeps & { readonly calls: CallTrackingStore },
): Promise<KeypressOutcome> {
  if (!deps.live) return { kind: "off" };
  const { number } = input;
  const call = await deps.calls.callBySid(input.callSid);
  if (!call || call.slug !== number.slug || call.trackingNumberId !== number.id || call.status !== "missed") return { kind: "off" };
  const tenant = await deps.tenant(number.slug);
  if (!tenant || !growthSmsAllows(tenant.plan, deps.live)) return { kind: "off" };

  const at = nowOf(deps);
  const press = await deps.store.recordKeypress({
    slug: number.slug,
    trackingNumberId: number.id,
    providerCallSid: call.providerCallSid,
    caller: call.caller,
    digits: input.digits,
    promptVersion: MISSED_CALL_PROMPT_VERSION,
    at,
  });
  if (press.duplicate) return { kind: "duplicate" };
  const keypress = press.row;
  const grantId = await liveReplyGrant(number.slug, deps);
  const settle = async (outcome: { status: "skipped"; skipReason: ReplySkipReason } | { status: "sent"; sid: string } | { status: "failed" }): Promise<KeypressOutcome> => {
    const { row } = await deps.store.recordReply(number.slug, keypress.id, {
      consentGrantId: grantId,
      status: outcome.status,
      skipReason: outcome.status === "skipped" ? outcome.skipReason : null,
      providerMessageSid: outcome.status === "sent" ? outcome.sid : null,
      at,
    });
    return { kind: "recorded", keypress, reply: row };
  };

  if (!keypress.consented) return settle({ status: "skipped", skipReason: "no_keypress" });
  if (grantId === null) return settle({ status: "skipped", skipReason: "no_owner_grant" });
  const caller = keypress.caller;
  if (!isE164(caller)) return settle({ status: "skipped", skipReason: "no_caller" });
  const channel = clientChannel(number);
  if (!(await deps.seam.sender.campaignApproved(channel).catch(() => false))) return settle({ status: "skipped", skipReason: "campaign_not_approved" });
  if (await deps.seam.isSuppressed(number.slug, caller).catch(() => true)) return settle({ status: "skipped", skipReason: "suppressed" });
  if (!deps.telephony) return settle({ status: "skipped", skipReason: "lookup_failed" });
  let line;
  try {
    line = await deps.telephony.lookupLineType({ e164: caller });
  } catch {
    return settle({ status: "skipped", skipReason: "lookup_failed" });
  }
  if (!textable(line)) return settle({ status: "skipped", skipReason: "landline" });

  // INV-10 SG1: a sample tenant's callers are never texted. Throws before any send.
  refuseSampleTenant(number.slug, "outbound");
  let sid: string;
  try {
    sid = (await deps.seam.sender.send({ channel, to: caller, body: instantReplyText({ businessName: tenant.businessName, businessPhone: displayPhone(number.e164) }) })).messageSid;
  } catch {
    return settle({ status: "failed" });
  }
  const out = await settle({ status: "sent", sid });
  // One billable text against the plan's included 200 (#12's meter). Owner alerts never reach here.
  await deps.seam.recordUsage(number.slug, { texts: 1 }).catch(() => null);
  return out;
}
