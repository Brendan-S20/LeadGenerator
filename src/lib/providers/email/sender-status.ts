/**
 * The transactional provider switch and what it resolves to, without building
 * a sender (issue #83). `./select` builds the sender from the same answer; the
 * ops service health row and the quote form's live check read it here, so
 * neither imports the dev outbox fake or a send path to learn whether mail can
 * go. Pure, per call, never throws.
 */

import { readResendConfig } from "./resend";
import { readSmtpConfig } from "./smtp";
import { TRANSACTIONAL_FROM_DISPLAY_NAME } from "./templates";

export type EmailEnv = Readonly<Record<string, string | undefined>>;

/** The explicit provider switch (issue #83). Read per call. */
export const TRANSACTIONAL_EMAIL_PROVIDER_ENV = "TRANSACTIONAL_EMAIL_PROVIDER";

export type TransactionalEmailProviderChoice = "smtp" | "resend";

/** The switch's value, `smtp` when unset or blank, or null for a value that names no provider. */
export function transactionalEmailProviderOf(env: EmailEnv = process.env): TransactionalEmailProviderChoice | null {
  const raw = env[TRANSACTIONAL_EMAIL_PROVIDER_ENV]?.trim().toLowerCase() ?? "";
  if (raw === "" || raw === "smtp") return "smtp";
  if (raw === "resend") return "resend";
  return null;
}

/**
 * What `transactionalEmailFromEnv` would do with this env, as a status, for
 * the screens and gates that must agree with it without building a sender
 * (the ops service health row, the quote form's live check):
 *   smtp      the SMTP adapter would be selected.
 *   resend    the Resend adapter would be selected.
 *   invalid   no sender, because the configuration is wrong; `reason` names
 *             the variable, never its value.
 *   absent    the switch is smtp or unset and no SMTP variable is set: the
 *             outbox fake in files mode, no sender under postgres.
 */
export type TransactionalSenderStatus =
  | { readonly kind: "smtp" }
  | { readonly kind: "resend" }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "absent" };

export function transactionalSenderStatusOf(env: EmailEnv = process.env): TransactionalSenderStatus {
  const choice = transactionalEmailProviderOf(env);
  if (choice === null) return { kind: "invalid", reason: `${TRANSACTIONAL_EMAIL_PROVIDER_ENV} is not smtp or resend` };
  if (choice === "resend") {
    const resend = readResendConfig(env);
    if (resend.status === "complete") return { kind: "resend" };
    return { kind: "invalid", reason: resend.status === "absent" ? `${TRANSACTIONAL_EMAIL_PROVIDER_ENV} is resend but RESEND_API_KEY is unset` : resend.reason };
  }
  const smtp = readSmtpConfig(env);
  if (smtp.status === "complete") return { kind: "smtp" };
  if (smtp.status === "invalid") return { kind: "invalid", reason: smtp.reason };
  return { kind: "absent" };
}


/**
 * Issue #219: the From header the selected transactional adapter would put on
 * a template that names no sender of its own, as `Name <address>`, or null
 * when no live adapter is selected (the dev outbox fake has no From; no
 * sender at all has none either). The ops Send photo link confirm and receipt
 * show it. The address is configuration, not a secret.
 */
export function transactionalFromHeaderOf(env: EmailEnv = process.env): string | null {
  const choice = transactionalEmailProviderOf(env);
  if (choice === null) return null;
  if (choice === "resend") {
    const resend = readResendConfig(env);
    return resend.status === "complete" ? `${TRANSACTIONAL_FROM_DISPLAY_NAME} <${resend.config.from}>` : null;
  }
  const smtp = readSmtpConfig(env);
  return smtp.status === "complete" ? `${TRANSACTIONAL_FROM_DISPLAY_NAME} <${smtp.config.from}>` : null;
}
