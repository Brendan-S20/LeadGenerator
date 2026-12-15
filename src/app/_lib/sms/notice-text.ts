import type { UsageResource } from "@/lib/providers/db/sms";
import type { SmsNotice } from "./notify";

/**
 * Issue #12: the subject and plain-text body of each texting alert in
 * `SmsNotice`. Pure. Nothing imports this yet and nothing is sent: emailing
 * these still needs templates in the closed union
 * (`src/lib/providers/email/templates.ts`, INV-8) and compliance review of
 * the wording. The recipient stays with the notifier.
 *
 * The owner line names no price or invoice. The new-text email's approved words
 * are in `owner-notices.ts`, not here.
 */

export interface SmsNoticeText {
  readonly subject: string;
  readonly text: string;
}

const count = (n: number): string => n.toLocaleString("en-US");
const unit = (resource: UsageResource): string => (resource === "texts" ? "texts" : "call minutes");

export function smsNoticeText(notice: Exclude<SmsNotice, { kind: "owner_inbound" }>): SmsNoticeText {
  switch (notice.kind) {
    case "owner_usage": {
      const line = `You have used ${count(notice.used)} of your ${count(notice.included)} included ${unit(notice.resource)} this billing period.`;
      return { subject: line.slice(0, -1), text: `${line} Nothing stops working.` };
    }
    case "support_spike":
      return {
        subject: `Usage spike: ${notice.slug}, ${unit(notice.resource)}, ${notice.day}`,
        text: [
          `Tenant: ${notice.slug}`,
          `Resource: ${unit(notice.resource)}`,
          `Day: ${notice.day}`,
          `Count that day: ${count(notice.count)}`,
          // A new tenant is measured against its plan's daily share (`spikeVerdict`), so this is not always its own average.
          `Compared with: ${count(notice.average)} a day (recent daily average, or the plan's daily share for a new tenant)`,
          "",
          "Nothing was stopped or slowed.",
          `Details: /ops/prospects/${notice.slug}`,
        ].join("\n"),
      };
  }
}
