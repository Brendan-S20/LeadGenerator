import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { callablePhone } from "@/app/_lib/accounts/phone-gate";
import type { CallRow, CallTrackingStore, CallerIdMode, RecordingGrant, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { CALLER_ID_MODES } from "@/lib/providers/db/call-tracking";
import { toE164, type TelephonyProvider } from "@/lib/providers/telephony";
import { RECORDING_NOTICE, recordingConsentStatement } from "./copy";
import { CALL_TRACKING_LIVE } from "./flag";
import { callTrackingAllows, trackingNumberAllows } from "./gate";
import { filterCalls, type CallFilter } from "./log";
import { WEBHOOK_PATH } from "./wiring";

/**
 * Issue #11: the owner's half of call tracking in /account. Getting a
 * number, choosing what the owner's phone shows, turning recording on and
 * off, and reading the log. Every action checks the plan and the flag again
 * on the server; the view renders nothing while either says no.
 *
 * Only the site number is provisioned here. The Business Profile number
 * (source `gbp`) waits for GBP API access and the owner's profile consent
 * (ADR-0049): nothing in this file touches Google.
 */

export interface OwnerDeps {
  readonly store: CallTrackingStore;
  readonly telephony?: TelephonyProvider;
  readonly live?: boolean;
  /** GROWTH_SMS_ALERTS_LIVE (issue #68): lets a Growth tenant provision its one number. */
  readonly growthLive?: boolean;
  readonly now?: () => Date;
  /** CALL_TRACKING_WEBHOOK_ORIGIN, resolved. Null refuses provisioning: a number must never point at nowhere. */
  readonly origin?: string | null;
}

type Plan = Pick<SubscriptionRecord, "state" | "tier">;

export type OwnerCallView =
  | { readonly kind: "hidden" }
  | { readonly kind: "error" }
  | { readonly kind: "none"; readonly phoneOnRecord: boolean }
  | {
      readonly kind: "ready";
      readonly number: TrackingNumberRow;
      readonly statement: string;
      readonly notice: string;
      readonly grant: RecordingGrant | null;
      readonly calls: readonly CallRow[];
      readonly totalInRange: number;
      readonly filter: CallFilter;
    };

/** Rows the page draws. The CSV carries every row in the range. */
export const PAGE_ROWS = 200;

export async function ownerCallView(
  slug: string,
  subscription: Plan,
  owner: { readonly businessName: string; readonly phone: string | null | undefined; readonly timeZone: string },
  filter: CallFilter,
  deps: OwnerDeps,
): Promise<OwnerCallView> {
  if (!callTrackingAllows(subscription, deps.live)) return { kind: "hidden" };
  try {
    const number = await deps.store.activeNumber(slug, "site");
    if (!number) return { kind: "none", phoneOnRecord: callablePhone({ phone: owner.phone ?? null }) !== null };
    const [rows, grants] = await Promise.all([deps.store.calls(slug), deps.store.recordingGrants(slug)]);
    const inRange = filterCalls(rows, filter, owner.timeZone);
    return {
      kind: "ready",
      number,
      statement: recordingConsentStatement(owner.businessName),
      notice: RECORDING_NOTICE,
      grant: grants.find((g) => g.id === number.recordingGrantId && g.revokedAt === null) ?? null,
      calls: inRange.slice(0, PAGE_ROWS),
      totalInRange: inRange.length,
      filter,
    };
  } catch {
    return { kind: "error" };
  }
}

export type OwnerCallOutcome =
  | "provisioned"
  | "exists"
  | "no_number"
  | "no_phone"
  | "callerid"
  | "recording_on"
  | "recording_off"
  | "agree"
  | "off"
  | "failed";

/** One in-flight buy per tenant, so two clicks cannot both pass the "no number yet" check. */
const provisioning = new Map<string, Promise<void>>();

/**
 * Buys one local number in the owner's area code and stores it for the site.
 * The owner's own phone (business_facts) is where calls forward. Never buys
 * a second: an existing live site number answers `exists` with no search.
 * If the number is bought and the save fails, it is given back before the
 * answer, so a retry does not buy another one we would keep paying for.
 */
export async function provisionSiteNumber(
  slug: string,
  subscription: Plan,
  owner: { readonly phone: string | null | undefined },
  deps: OwnerDeps,
): Promise<OwnerCallOutcome> {
  if (!trackingNumberAllows(subscription, deps.live, deps.growthLive)) return "off";
  const forwardTo = toE164(owner.phone ?? null);
  if (!forwardTo) return "no_phone";
  if (!deps.telephony || !deps.origin) return "failed";
  const previous = provisioning.get(slug) ?? Promise.resolve();
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const turn = previous.then(() => gate);
  provisioning.set(slug, turn);
  try {
    await previous.catch(() => {});
    return await buySiteNumber(slug, forwardTo, deps);
  } finally {
    open();
    if (provisioning.get(slug) === turn) provisioning.delete(slug);
  }
}

async function buySiteNumber(slug: string, forwardTo: string, deps: OwnerDeps): Promise<OwnerCallOutcome> {
  const telephony = deps.telephony;
  const origin = deps.origin;
  if (!telephony || !origin) return "failed";
  try {
    if (await deps.store.activeNumber(slug, "site")) return "exists";
    const areaCode = forwardTo.slice(2, 5);
    const found = (await telephony.searchLocalNumbers({ areaCode, limit: 5 })).filter((n) => n.e164 !== forwardTo);
    const pick = found[0];
    if (!pick) return "no_number";
    // Issue #12 passes the client's subaccount SID as `account` here.
    const bought = await telephony.purchaseNumber({
      e164: pick.e164,
      voiceUrl: `${origin}${WEBHOOK_PATH}/voice`,
      friendlyName: `customerready site ${slug}`.slice(0, 64),
    });
    try {
      await deps.store.saveNumber(slug, {
        source: "site",
        e164: bought.e164,
        providerSid: bought.sid,
        providerAccount: bought.account,
        forwardTo,
        at: (deps.now ?? (() => new Date()))(),
      });
    } catch {
      try {
        await telephony.releasePurchased({ sid: bought.sid, account: bought.account });
      } catch {
        // Still failed. The number may remain at Twilio until someone releases it.
      }
      return "failed";
    }
    return "provisioned";
  } catch {
    return "failed";
  }
}

export async function setCallerId(slug: string, subscription: Plan, mode: string, deps: OwnerDeps): Promise<OwnerCallOutcome> {
  if (!callTrackingAllows(subscription, deps.live)) return "off";
  if (!(CALLER_ID_MODES as readonly string[]).includes(mode)) return "failed";
  try {
    const number = await deps.store.activeNumber(slug, "site");
    if (!number) return "failed";
    await deps.store.setCallerIdMode(slug, number.id, mode as CallerIdMode);
    return "callerid";
  } catch {
    return "failed";
  }
}

/**
 * Recording on: an explicit owner action with the box ticked. Writes the
 * `call_recording` grant with the exact statement shown and its action_log
 * row, in one store call (INV-1's shape for a non-Google class).
 */
export async function turnRecordingOn(
  slug: string,
  subscription: Plan,
  input: { readonly agreed: boolean; readonly businessName: string; readonly by: string },
  deps: OwnerDeps,
): Promise<OwnerCallOutcome> {
  if (!callTrackingAllows(subscription, deps.live)) return "off";
  if (!input.agreed) return "agree";
  try {
    const number = await deps.store.activeNumber(slug, "site");
    if (!number) return "failed";
    if (number.recordingEnabled) return "recording_on";
    await deps.store.enableRecording(slug, number.id, {
      by: input.by,
      evidence: recordingConsentStatement(input.businessName),
      at: (deps.now ?? (() => new Date()))(),
    });
    return "recording_on";
  } catch {
    return "failed";
  }
}

/**
 * Recording off works whatever the plan, so a downgraded or canceled owner can
 * always stop recording. It refuses while CALL_TRACKING_LIVE is false, like
 * every other owner action (issue #166): with the flag off the voice webhook
 * answers 404, so no call is put through or recorded, and the store is not
 * touched. Once the flag is on, the off switch is available on any plan.
 */
export async function turnRecordingOff(slug: string, input: { readonly by: string }, deps: OwnerDeps): Promise<OwnerCallOutcome> {
  if (!(deps.live ?? CALL_TRACKING_LIVE)) return "off";
  try {
    const number = await deps.store.activeNumber(slug, "site");
    if (!number || !number.recordingEnabled) return "recording_off";
    await deps.store.disableRecording(slug, number.id, { by: input.by, at: (deps.now ?? (() => new Date()))() });
    return "recording_off";
  } catch {
    return "failed";
  }
}
