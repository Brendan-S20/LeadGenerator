import { unwiredSmsSender, type E164, type SmsSender } from "@/lib/providers/telephony";

/**
 * Issue #68: the seam #12 fills. Everything #68 needs from the SMS stack it
 * does not own:
 *
 *   sender        `SmsSender` from `@/lib/providers/telephony/sms`: the
 *                 Twilio Messages call through the client's subaccount or
 *                 CustomerReady's campaign, and `campaignApproved` for each.
 *                 #12's SMS_LIVE gate belongs inside it.
 *   isSuppressed  whether a customer's number is on the business's
 *                 suppression list (`outbound_suppressions`, extended to
 *                 phone numbers by #12). A customer's STOP lands there.
 *   recordUsage   one billable text against the plan's included 200
 *                 (`GROWTH_ALLOWANCE`), for #12's meter and 80% alert.
 *
 * And the other direction, #12's inbound handler calls into #68:
 *
 *   `applyOwnerKeyword` (./owner) for STOP, START and HELP from an owner's
 *   registered mobile, and `alertOnInboundText` (./alerts) for a new inbound
 *   text with no open conversation.
 *
 * Until #12 lands the seam is unwired and fails closed: no campaign is
 * approved, every number reads as suppressed, and every send refuses.
 */
export interface GrowthSmsSeam {
  readonly sender: SmsSender;
  isSuppressed(slug: string, e164: E164): Promise<boolean>;
  recordUsage(slug: string, usage: { readonly texts: number }): Promise<void>;
}

export function unwiredGrowthSmsSeam(): GrowthSmsSeam {
  return {
    sender: unwiredSmsSender(),
    async isSuppressed() {
      return true;
    },
    async recordUsage() {
      // Nothing can send while unwired, so there is nothing to meter.
    },
  };
}
