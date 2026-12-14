import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { SMS_KEYWORD_METHOD, type OwnerAlertSetting } from "@/lib/providers/db/growth-sms";
import { toE164 } from "@/lib/providers/telephony";
import { keywordOf, type Keyword } from "@/app/_lib/sms/keywords";
import { sendOptInConfirmation } from "./alerts";
import { OWNER_HELP_REPLY, OWNER_START_REPLY, OWNER_STOP_REPLY, START_EVIDENCE, ownerOptInEvidence, ownerOptInStatement, versionOf } from "./copy";
import { nowOf, type GrowthSmsDeps } from "./deps";
import { growthSmsAllows } from "./gate";
import { applyUnsavedStop, recordUnsavedStop } from "./unsaved-stop";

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
      /** False until the CustomerReady campaign is approved: the choice is saved, nothing sends. */
      readonly platformReady: boolean;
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
    const [setting, platformReady, number] = await Promise.all([
      deps.store.settings(slug).then(async (s) => (s && (await applyUnsavedStop(s, deps).catch(() => false)) ? deps.store.settings(slug) : s)),
      deps.seam.sender.campaignApproved({ kind: "platform" }).catch(() => false),
      plan.tier === "growth" && deps.numbers ? deps.numbers.activeNumber(slug, "site") : Promise.resolve(null),
    ]);
    return {
      kind: "ready",
      setting,
      statement: ownerOptInStatement(),
      platformReady,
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
  // The grant records the whole checkbox text, links included; the version is of that exact text.
  const evidence = ownerOptInEvidence();
  try {
    const { setting } = await deps.store.optIn(slug, {
      mobile,
      by: input.by,
      method: "portal_toggle",
      evidence,
      version: versionOf(evidence),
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

export type OwnerKeyword = Keyword;

/**
 * The carrier keyword a text is, or null. The same parser and the same lists
 * as a customer's text (`@/app/_lib/sms/keywords`, which the campaign
 * registration lists): whole message only, case, spaces and surrounding
 * punctuation ignored. A separate, narrower parser here missed "Stop?",
 * "STOP," and a quoted "STOP", so an owner's opt-out could go unrecorded.
 */
export function ownerKeyword(body: string): OwnerKeyword | null {
  return keywordOf(body);
}

/**
 * For #12's inbound handler, on CustomerReady's campaign number: a keyword
 * from a mobile number registered for owner alerts. Returns the reply #12
 * sends, or null when the number is no owner's (then it is not ours to
 * answer). STOP turns alerts off for every business the number is registered
 * to, and /account shows them off. START turns them back on with a new
 * `sms_keyword` grant. HELP gives the support email and no phone number.
 *
 * STOP works whatever the flag says. START needs the flag on. One business
 * whose STOP cannot be written does not leave the others on: every one is
 * tried, then the first error is thrown and nothing is answered. With
 * GROWTH_SMS_ALERTS_LIVE on, an opt out that cannot be written but can be
 * recorded (`./unsaved-stop`) counts as taken, and is applied later.
 *
 * A START grant's evidence carries the message SID, so the same START
 * delivered again changes nothing and answers null, for every business on the
 * mobile: one that was already on the first time got no grant of its own, so
 * any one grant with the SID counts. A first delivery that changed nothing
 * (alerts already on) leaves no grant, so it cannot be told apart.
 */
export async function applyOwnerKeyword(
  from: string,
  keyword: OwnerKeyword,
  deps: GrowthSmsDeps,
  messageSid: string | null = null,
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
    let failure: { readonly error: unknown } | null = null;
    for (const row of rows) {
      try {
        if ((await deps.store.optOut(row.slug, { by, via: "sms_stop", at })) !== null) changed.push(row.slug);
      } catch (error) {
        const recorded = await recordUnsavedStop(row.slug, mobile, messageSid, at, deps);
        console.error(`[growth-sms] owner STOP not saved: ${row.slug} ${messageSid ?? "no message sid"} ${recorded ? "recorded to apply later" : "NOT recorded"}`);
        if (!recorded) failure ??= { error };
      }
    }
    if (failure) throw failure.error;
    return { reply: OWNER_STOP_REPLY, changed };
  }
  if (!deps.live) return null;
  const changed: string[] = [];
  const evidence = messageSid && /^(SM|MM)[0-9a-f]{32}$/.test(messageSid) ? `${START_EVIDENCE} MessageSid ${messageSid}` : START_EVIDENCE;
  if (evidence !== START_EVIDENCE) {
    for (const row of rows) if ((await deps.store.grants(row.slug)).some((g) => g.evidence === evidence)) return null;
  }
  for (let row of rows) {
    // A STOP that was never saved is applied first, so this START writes a new grant.
    if (await applyUnsavedStop(row, deps)) row = (await deps.store.settings(row.slug)) ?? row;
    if (row.enabled) continue;
    const tenant = await deps.tenant(row.slug);
    if (!tenant || !growthSmsAllows(tenant.plan, deps.live)) continue;
    // The version is of the words alone; the SID after them only names the delivery.
    await deps.store.optIn(row.slug, { mobile, by, method: SMS_KEYWORD_METHOD, evidence, version: versionOf(START_EVIDENCE), ip: null, at });
    changed.push(row.slug);
  }
  return { reply: OWNER_START_REPLY, changed };
}

