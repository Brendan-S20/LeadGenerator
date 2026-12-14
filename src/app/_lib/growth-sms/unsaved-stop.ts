import type { OwnerAlertSetting } from "@/lib/providers/db/growth-sms";
import { nowOf, type GrowthSmsDeps } from "./deps";

/**
 * Issues #68 and #12: an owner's STOP whose opt out could not be saved. It is
 * recorded as an `opt_out` row in #12's append only `sms_consent_events` (no
 * new table) and applied later: before an alert to that mobile, before a
 * START, and when /account is read. Only while GROWTH_SMS_ALERTS_LIVE is on.
 */
const MARK = "Owner alert STOP not saved.";

/** True when the STOP is on record. Never throws. */
export async function recordUnsavedStop(slug: string, mobile: string, messageSid: string | null, at: Date, deps: GrowthSmsDeps): Promise<boolean> {
  if (!deps.live || !deps.unsavedStops) return false;
  try {
    const evidence = messageSid && /^(SM|MM)[0-9a-f]{32}$/.test(messageSid) ? `${MARK} MessageSid ${messageSid}` : MARK;
    await deps.unsavedStops.appendConsent(slug, { phone: mobile, event: "opt_out", source: "keyword_stop", evidence, at });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a recorded STOP is newer than the owner's last consent, applying the
 * opt out if so. True even when applying fails again: the caller treats the
 * owner as stopped. A read that fails throws, so nothing is sent over it.
 */
export async function applyUnsavedStop(setting: OwnerAlertSetting, deps: GrowthSmsDeps): Promise<boolean> {
  if (!deps.live || !deps.unsavedStops || !setting.enabled) return false;
  const since = Date.parse(setting.consentedAt);
  const pending = (await deps.unsavedStops.consentEvents(setting.slug)).some(
    (e) => e.phone === setting.mobile && e.event === "opt_out" && e.evidence.startsWith(MARK) && Date.parse(e.at) >= since,
  );
  if (pending) await deps.store.optOut(setting.slug, { by: `sms:${setting.mobile}`, via: "sms_stop", at: nowOf(deps) }).catch(() => null);
  return pending;
}
