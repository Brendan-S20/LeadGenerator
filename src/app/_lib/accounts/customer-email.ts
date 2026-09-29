import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { EmailMessage } from "@/lib/providers/email";
import type { TransactionalEmail } from "@/lib/providers/types";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";

/**
 * The sender for every email a customer receives from the control app: the
 * claim magic link, the customer's own cancel notice, the receipt. Security
 * review 2026-09-28, M2.
 *
 * Before this these read `providers().email`, which the billing bootstrap
 * filled with the outbox fake whenever nothing was registered, so on a real
 * deployment a customer's sign-in link was written to a file and the claim
 * page said "Check your email". Now they go through the same join point as
 * the ops and owner photo mail, `transactionalEmailFromEnv`:
 *
 *   SMTP env complete          the SMTP adapter, real mail.
 *   SMTP partial or malformed  null.
 *   no SMTP, files mode        the outbox fake (development and tests).
 *   no SMTP, postgres mode     null.
 *
 * Null is a named refusal (`email_unavailable`) at every caller, never a
 * silent skip and never a pretend send.
 */

export type CustomerEmailSender = Pick<TransactionalEmail, "send">;

export function customerEmailSender(env: Readonly<Record<string, string | undefined>> = process.env): CustomerEmailSender | null {
  return transactionalEmailFromEnv(env);
}

export type CustomerSendResult = { ok: true } | { ok: false; reason: "email_unavailable" };

/**
 * Sends through `sender` (default: `customerEmailSender()`), refusing by name
 * when there is none. `slug` is the tenant the message is about: a made-up
 * sample is refused first (SG1, docs/03 INV-10, sprint kk), before anything
 * is sent.
 */
export async function sendCustomerEmail(
  slug: string,
  message: EmailMessage,
  sender: CustomerEmailSender | null = customerEmailSender(),
): Promise<CustomerSendResult> {
  refuseSampleTenant(slug, "transactional_email");
  if (!sender) return { ok: false, reason: "email_unavailable" };
  await sender.send(message);
  return { ok: true };
}
