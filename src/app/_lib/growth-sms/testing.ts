import { memoryGrowthSms } from "@/lib/providers/db/growth-sms";
import { fakeSmsSender, fakeTelephony, type E164, type LineType } from "@/lib/providers/telephony";
import type { GrowthSmsDeps } from "./deps";
import type { GrowthSmsSeam } from "./seam";

/** Shared fixtures for the #68 tests. No live Twilio anywhere: a fake sender, a fake lookup. */

export const BUSINESS = "Alpha Plumbing";
export const TZ = "America/Detroit";
export const OWNER_MOBILE: E164 = "+16165550177";

export function smsWorld(
  opts: {
    plan?: { state: string; tier: string };
    approved?: { platform?: boolean; client?: boolean };
    suppressed?: readonly string[];
    lines?: Record<string, LineType>;
    lookupFails?: boolean;
    now?: () => Date;
    leadCaptureLive?: boolean;
    live?: boolean;
  } = {},
) {
  const store = memoryGrowthSms();
  const sender = fakeSmsSender({ approved: opts.approved });
  const usage: Array<{ slug: string; texts: number }> = [];
  const suppressedChecks: string[] = [];
  const seam: GrowthSmsSeam = {
    sender,
    async isSuppressed(_slug, e164) {
      suppressedChecks.push(e164);
      return (opts.suppressed ?? []).includes(e164);
    },
    async recordUsage(slug, u) {
      usage.push({ slug, texts: u.texts });
    },
  };
  const lookup = fakeTelephony({ lines: opts.lines, lookupFails: opts.lookupFails });
  let clock = new Date("2026-11-10T15:00:00Z");
  const deps: GrowthSmsDeps = {
    live: opts.live ?? true,
    store,
    seam,
    telephony: lookup,
    leadCaptureLive: opts.leadCaptureLive ?? false,
    tenant: async () => ({ plan: (opts.plan ?? { state: "active", tier: "growth" }) as never, businessName: BUSINESS, timeZone: TZ }),
    now: opts.now ?? (() => clock),
  };
  return {
    store,
    sender,
    usage,
    suppressedChecks,
    lookup,
    deps,
    setNow(d: Date) {
      clock = d;
    },
  };
}

/** Turns alerts on for `alpha` the way /account does. */
export async function optedIn(w: ReturnType<typeof smsWorld>, slug = "alpha", mobile: string = OWNER_MOBILE) {
  const { optInOwnerAlerts } = await import("./owner");
  const out = await optInOwnerAlerts(
    slug,
    { state: "active", tier: "growth" },
    { mobile, agreed: true, businessName: BUSINESS, timeZone: TZ, by: "owner:acct_1", ip: "203.0.113.9" },
    w.deps,
  );
  if (out !== "on") throw new Error(`opt in failed: ${out}`);
  // The confirmation is not a request alert; tests count alerts after it.
  w.sender.sent.length = 0;
}

/** Turns the missed-call reply on for `alpha` the way /account does. */
export async function replyOn(w: ReturnType<typeof smsWorld>, slug = "alpha", tracking = "+16165550100") {
  const { turnInstantReplyOn } = await import("./owner");
  const out = await turnInstantReplyOn(slug, { state: "active", tier: "growth" }, { agreed: true, businessName: BUSINESS, trackingE164: tracking, by: "owner:acct_1", ip: "203.0.113.9" }, w.deps);
  if (out !== "reply_on") throw new Error(`reply on failed: ${out}`);
}
