import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { SMS_KEYWORD_METHOD, type OwnerAlertSetting } from "@/lib/providers/db/growth-sms";
import { toE164 } from "@/lib/providers/telephony";
import { sendOptInConfirmation } from "./alerts";
import { displayPhone } from "@/app/_lib/call-tracking/log";
import type { InstantReplySetting } from "@/lib/providers/db/growth-sms";
import { OWNER_HELP_REPLY, OWNER_START_REPLY, OWNER_STOP_REPLY, START_EVIDENCE, instantReplyStatement, ownerOptInStatement, versionOf } from "./copy";
import { nowOf, type GrowthSmsDeps } from "./deps";
import { growthSmsAllows } from "./gate";

/**
 * Issue #68: the owner's half of text alerts. Opt in from /account with a
 * mobile number and an unchecked box (not required to buy), opt out from
 * /account, and STOP, START and HELP from the owner's phone (routed here by
 * #12's inbound handler). Every opt in writes a `consent_grants` row of class
 * `sms_owner_alerts` with the exact words, and an `action_log` row naming it;
 * the number, the words' version hash, the time and the IP sit on the
 * settings row. Every opt out revokes the grant and logs that.
 */

type Plan = Pick<SubscriptionRecord, "state" | "tier">;

export type OwnerAlertsView =
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | {
      readonly kind: "ready";
      readonly setting: OwnerAlertSetting | null;
      /** The words shown beside the box, as they will be stored. */
      readonly statement: string;
      /** The owner's business phone, offered as the mobile when nothing is saved. Never pre-ticks the box. */
      readonly suggestedMobile: string | null;
      /** False until the CustomerReady campaign is approved: the choice is saved, nothing sends. */
      readonly platformReady: boolean;
      /** The missed-call reply: its setting, and the words the owner agrees to (null until a tracking number exists). */
      readonly reply: { readonly setting: InstantReplySetting | null; readonly statement: string | null };
      /** Growth only: its one tracking number (Command manages its number in the call tracking section). */
      readonly growthNumber: { readonly number: TrackingNumberRow | null; readonly phoneOnRecord: boolean } | null;
    };

export async function ownerAlertsView(
  slug: string,
  plan: Plan,
  owner: { readonly businessName: string; readonly phone: string | null | undefined },
  deps: GrowthSmsDeps & { readonly numbers?: CallTrackingStore },
): Promise<OwnerAlertsView> {
  if (!growthSmsAllows(plan, deps.live)) return { kind: "hidden" };
  try {
    const [setting, platformReady, number, reply] = await Promise.all([
      deps.store.settings(slug),
      deps.seam.sender.campaignApproved({ kind: "platform" }).catch(() => false),
      deps.numbers ? deps.numbers.activeNumber(slug, "site") : Promise.resolve(null),
      deps.store.instantReply(slug),
    ]);
    return {
      kind: "ready",
      setting,
      statement: ownerOptInStatement(owner.businessName),
      suggestedMobile: toE164(owner.phone ?? null),
      platformReady,
      reply: { setting: reply, statement: number ? instantReplyStatement(owner.businessName, displayPhone(number.e164)) : null },
      growthNumber: plan.tier === "growth" ? { number, phoneOnRecord: toE164(owner.phone ?? null) !== null } : null,
    };
  } catch {
    return { kind: "error" };
  }
}

export type OwnerAlertOutcome = "on" | "off" | "agree" | "mobile" | "failed";

export async function optInOwnerAlerts(
  slug: string,
  plan: Plan,
  input: {
    readonly mobile: string;
    readonly agreed: boolean;
    readonly businessName: string;
    readonly timeZone: string;
    readonly by: string;
    readonly ip: string | null;
  },
  deps: GrowthSmsDeps,
): Promise<OwnerAlertOutcome> {
  if (!growthSmsAllows(plan, deps.live)) return "off";
  if (!input.agreed) return "agree";
  const mobile = toE164(input.mobile);
  if (!mobile) return "mobile";
  const statement = ownerOptInStatement(input.businessName);
  try {
    const { setting } = await deps.store.optIn(slug, {
      mobile,
      by: input.by,
      method: "portal_toggle",
      evidence: statement,
      version: versionOf(statement),
      ip: input.ip,
      at: nowOf(deps),
    });
    // The confirmation is best effort: the consent is recorded whether or not it sends.
    await sendOptInConfirmation(slug, setting, input.businessName, input.timeZone, deps).catch(() => null);
    return "on";
  } catch {
    return "failed";
  }
}

/** Off works whatever the plan or flag: an owner can always stop alerts. */
export async function optOutOwnerAlerts(slug: string, input: { readonly by: string }, deps: Pick<GrowthSmsDeps, "store" | "now">): Promise<OwnerAlertOutcome> {
  try {
    await deps.store.optOut(slug, { by: input.by, via: "account", at: nowOf(deps) });
    return "off";
  } catch {
    return "failed";
  }
}

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"]);
const START_WORDS = new Set(["START", "UNSTOP", "YES"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);

export type OwnerKeyword = "stop" | "start" | "help";

/** The carrier keyword a text is, or null. Whole message only, case and spacing ignored. */
export function ownerKeyword(body: string): OwnerKeyword | null {
  const word = body.trim().toUpperCase().replace(/[\s.!]+$/g, "");
  if (STOP_WORDS.has(word)) return "stop";
  if (START_WORDS.has(word)) return "start";
  if (HELP_WORDS.has(word)) return "help";
  return null;
}

/**
 * For #12's inbound handler, on CustomerReady's campaign number: a keyword
 * from a mobile number registered for owner alerts. Returns the reply #12
 * sends, or null when the number is no owner's (then it is not ours to
 * answer). STOP turns alerts off for every business the number is registered
 * to, and /account shows them off. START turns them back on with a new
 * `sms_keyword` grant. HELP gives the support email and no phone number.
 *
 * STOP works whatever the flag says. START needs the flag on.
 */
export async function applyOwnerKeyword(
  from: string,
  keyword: OwnerKeyword,
  deps: GrowthSmsDeps,
): Promise<{ readonly reply: string; readonly changed: readonly string[] } | null> {
  const mobile = toE164(from);
  if (!mobile) return null;
  const rows = await deps.store.settingsByMobile(mobile);
  if (rows.length === 0) return null;
  const at = nowOf(deps);
  const by = `sms:${mobile}`;
  if (keyword === "help") return { reply: OWNER_HELP_REPLY, changed: [] };
  if (keyword === "stop") {
    const changed: string[] = [];
    for (const row of rows) {
      if ((await deps.store.optOut(row.slug, { by, via: "sms_stop", at })) !== null) changed.push(row.slug);
    }
    return { reply: OWNER_STOP_REPLY, changed };
  }
  if (!deps.live) return null;
  const changed: string[] = [];
  for (const row of rows) {
    if (row.enabled) continue;
    const tenant = await deps.tenant(row.slug);
    if (!tenant || !growthSmsAllows(tenant.plan, deps.live)) continue;
    await deps.store.optIn(row.slug, { mobile, by, method: SMS_KEYWORD_METHOD, evidence: START_EVIDENCE, version: versionOf(START_EVIDENCE), ip: null, at });
    changed.push(row.slug);
  }
  return { reply: OWNER_START_REPLY, changed };
}

export type ReplyOutcome = "reply_on" | "reply_off" | "agree" | "off" | "no_phone" | "failed";

/**
 * The owner turns the missed-call reply on: an explicit action with the box
 * ticked, writing an `sms_instant_reply` grant whose evidence quotes the
 * reply, and its action_log row. Needs the tracking number the reply is sent
 * from, because the words name it.
 */
export async function turnInstantReplyOn(
  slug: string,
  plan: Plan,
  input: { readonly agreed: boolean; readonly businessName: string; readonly trackingE164: string | null; readonly by: string; readonly ip: string | null },
  deps: GrowthSmsDeps,
): Promise<ReplyOutcome> {
  if (!growthSmsAllows(plan, deps.live)) return "off";
  if (!input.agreed) return "agree";
  if (!input.trackingE164) return "no_phone";
  const statement = instantReplyStatement(input.businessName, displayPhone(input.trackingE164));
  try {
    const cur = await deps.store.instantReply(slug);
    if (cur?.enabled) return "reply_on";
    await deps.store.enableInstantReply(slug, { by: input.by, evidence: statement, version: versionOf(statement), ip: input.ip, at: nowOf(deps) });
    return "reply_on";
  } catch {
    return "failed";
  }
}

/** Off works whatever the plan or flag. */
export async function turnInstantReplyOff(slug: string, input: { readonly by: string }, deps: Pick<GrowthSmsDeps, "store" | "now">): Promise<ReplyOutcome> {
  try {
    await deps.store.disableInstantReply(slug, { by: input.by, at: nowOf(deps) });
    return "reply_off";
  } catch {
    return "failed";
  }
}
