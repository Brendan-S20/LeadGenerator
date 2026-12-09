import { twilioCampaignSmsSender, unwiredSmsSender, type SmsSender, type TwilioOptions } from "@/lib/providers/telephony";

/**
 * Issue #68: the seam the real sender fills. Owner alerts go out on
 * CustomerReady's own campaign (the HoundStackISV primary brand), so all #68
 * needs from the SMS stack is `SmsSender` from
 * `@/lib/providers/telephony/sms`: one Twilio Messages send on that campaign,
 * and `campaignApproved` for it. #12's (PR #158's) `SMS_LIVE`-style gate
 * belongs inside it.
 *
 * And the other direction, the inbound handler on the CustomerReady number
 * calls into #68: `applyOwnerKeyword` (./owner) for STOP, START and HELP from
 * an owner's registered mobile, and `alertOnInboundText` (./alerts) for a new
 * inbound text with no open conversation.
 *
 * Until the flag is on the seam fails closed: no campaign is approved and every
 * send refuses.
 */
export interface GrowthSmsSeam {
  readonly sender: SmsSender;
}

export function unwiredGrowthSmsSeam(): GrowthSmsSeam {
  return { sender: unwiredSmsSender() };
}

/** The real sender on the CustomerReady campaign. Wired only behind GROWTH_SMS_ALERTS_LIVE (see wiring.ts). */
export function twilioGrowthSmsSeam(options: Omit<TwilioOptions, "live"> = {}): GrowthSmsSeam {
  return { sender: twilioCampaignSmsSender(options) };
}
