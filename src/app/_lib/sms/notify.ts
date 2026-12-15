import type { UsageResource } from "@/lib/providers/db/sms";
import { SMS_HELP_EMAIL } from "./copy";

/**
 * Issue #12: who hears about texting events.
 *
 *   ownerInbound  the owner, for each new inbound text (no body in the alert)
 *   ownerUsage    the owner, once per resource per period at 80%
 *   supportSpike  the support inbox (CONTACT_INBOX), the same day, on a spike
 *
 * The recorder keeps each notice; `../ops/sms-spike-mail.ts` also mails a spike to
 * ops. The owner notices send nothing. The transactional email
 * templates are a closed union (INV-8, `src/lib/providers/email/templates.ts`)
 * and adding three is a compliance-reviewed change of its own; until it lands
 * the 80% and spike notices are still visible, in /account and /ops, from the
 * usage_alerts rows. No email or text is sent by anything in this file.
 */

export const SPIKE_ALERT_TO = SMS_HELP_EMAIL;

export type SmsNotice =
  | { readonly kind: "owner_inbound"; readonly slug: string; readonly at: string }
  | { readonly kind: "owner_usage"; readonly slug: string; readonly resource: UsageResource; readonly used: number; readonly included: number }
  | { readonly kind: "support_spike"; readonly to: string; readonly slug: string; readonly resource: UsageResource; readonly day: string; readonly count: number; readonly average: number };

export interface SmsNotifier {
  ownerInbound(args: { readonly slug: string; readonly at: Date }): Promise<void>;
  ownerUsage(args: { readonly slug: string; readonly resource: UsageResource; readonly used: number; readonly included: number }): Promise<void>;
  supportSpike(args: { readonly slug: string; readonly resource: UsageResource; readonly day: string; readonly count: number; readonly average: number }): Promise<void>;
}

/** Keeps every notice in `notices`. The only notifier in this build. */
export function recordingNotifier(): SmsNotifier & { readonly notices: SmsNotice[] } {
  const notices: SmsNotice[] = [];
  return {
    notices,
    async ownerInbound({ slug, at }) {
      notices.push({ kind: "owner_inbound", slug, at: at.toISOString() });
    },
    async ownerUsage(a) {
      notices.push({ kind: "owner_usage", ...a });
    },
    async supportSpike(a) {
      notices.push({ kind: "support_spike", to: SPIKE_ALERT_TO, ...a });
    },
  };
}
