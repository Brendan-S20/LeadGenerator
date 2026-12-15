import { buildSmsUsageSpikeAlert, transactionalEmailFromEnv } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import type { SmsNotifier } from "@/app/_lib/sms/notify";

/**
 * Issue #12: mails a usage spike to ops (`OPS_ALERT_TO`, the one address an
 * ops alert may go to). Every other notice passes through. A text spike is
 * measured only while texting is on; a call-minute spike needs only call
 * tracking on (SIC ruling, Dec 15, 2026, docs/03). Both are off, so this sends
 * nothing today. The stored usage alert shows in /ops either way.
 */
export function withSpikeMail(
  inner: SmsNotifier,
  sender: () => TransactionalEmail | null = transactionalEmailFromEnv,
  env: Readonly<Record<string, string | undefined>> = process.env,
  log: (line: string) => void = (line) => console.warn(line),
): SmsNotifier {
  return {
    ownerInbound: (a) => inner.ownerInbound(a),
    ownerUsage: (a) => inner.ownerUsage(a),
    async supportSpike(a) {
      await inner.supportSpike(a);
      try {
        const message = buildSmsUsageSpikeAlert({ kind: "sms_usage_spike", ...a }, env);
        const mail = sender();
        if (!message || !mail) return log(`[sms] spike alert not sent for ${a.slug}: no recipient or sender`);
        await mail.send(message);
      } catch {
        log(`[sms] spike alert not sent for ${a.slug}`);
      }
    },
  };
}
