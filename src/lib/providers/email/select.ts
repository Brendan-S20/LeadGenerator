/**
 * Which transactional email provider this process may hand a customer's mail
 * to. INV-8 (transactional only), INV-2 (a customer is told within 48 hours,
 * and `action_log.notified_at` records when).
 *
 * There are two live adapters and one fake:
 *
 *   `./smtp`    nodemailer over SMTP (Google Workspace app-password SMTP on
 *               the product domain). The live sender today.
 *   `./resend`  Resend's HTTP API (`POST https://api.resend.com/emails`).
 *               Issue #83: the planned sender, built and tested, selected
 *               only by the explicit switch below.
 *   `./fake`    writes a JSON file to the dev outbox and delivers nothing.
 *               Right for development and tests, wrong for a real owner: a
 *               send that lands in a file resolves exactly like a delivered
 *               one, so it is never used where real customers live.
 *
 * THE SWITCH: `TRANSACTIONAL_EMAIL_PROVIDER`, `smtp` or `resend`, default
 * `smtp` when unset or blank. `RESEND_API_KEY` alone selects nothing: that
 * name already exists in Production, and its presence must never move live
 * mail. Moving to Resend is setting the switch; rolling back is setting it to
 * `smtp`, and the SMTP env is left in place for that.
 *
 *   switch = resend:
 *     RESEND_API_KEY set and well formed   the Resend adapter, in any backend.
 *     key missing or malformed, or         null. A selected-but-unusable
 *       NORTHLIGHT_SMTP_FROM or            Resend fails closed: never the
 *       NORTHLIGHT_REPLY_TO set to         SMTP adapter, never the fake.
 *       anything but the pinned            From and Reply-To are pinned in
 *       hello@ / support@                  code under Resend (`./resend`).
 *   switch = smtp, or unset (today's behavior, unchanged):
 *     SMTP env complete                    the SMTP adapter, sending real mail.
 *     SMTP env partial or malformed        null. A half-set or malformed SMTP
 *                                          config fails closed rather than swap
 *                                          silently to the fake's file
 *                                          "delivery", which would stamp
 *                                          INV-2's notified_at on an owner who
 *                                          was never told.
 *     SMTP env absent:
 *       DATA_BACKEND=postgres              null. Real customers live there
 *                                          (ADR-0017). Callers treat null as
 *                                          "no email can be sent", never as
 *                                          "skip it".
 *       anything else (files)              the outbox fake, writing to
 *                                          NORTHLIGHT_OUTBOX_DIR when set (the
 *                                          directory `/ops/outbox` reads), else
 *                                          `data/outbox/`.
 *   switch = anything else                 null, in every backend. A typo is
 *                                          not a choice of provider.
 *
 * Every caller of this function (sign-in and claim links, receipts, the
 * customer and operator notices, the photo emails, the site rebuilt notice,
 * the stock photo notice, lead delivery, the Command service emails, the
 * review reply digest and every ops alert) moves together when the switch
 * flips; none picks its own adapter. Review requests are not here: they go
 * through the outbound provider on their own domain (INV-8, ADR-0042).
 *
 * Resolved per call, never at import, and never throws, so a build needs no
 * key.
 *
 * Deliberately not `providers().email`: the owner photo emails are composed
 * inside the promote, whose import closure must not reach the provider
 * registry a model is fetched from (`src/app/_lib/photos/closure.test.ts`).
 */

import type { TransactionalEmail } from "../types";
import { fakeTransactionalEmailProvider } from "./fake";
import { readResendConfig, resendTransactionalEmailProvider } from "./resend";
import { transactionalEmailProviderOf, type EmailEnv } from "./sender-status";
import { readSmtpConfig, smtpTransactionalEmailProvider, type SmtpReceipt, type SmtpTransport } from "./smtp";
import type { EmailLogger } from "./log";

export {
  TRANSACTIONAL_EMAIL_PROVIDER_ENV,
  transactionalEmailProviderOf,
  transactionalSenderStatusOf,
  type EmailEnv,
  type TransactionalEmailProviderChoice,
  type TransactionalSenderStatus,
} from "./sender-status";

export const OUTBOX_DIR_ENV = "NORTHLIGHT_OUTBOX_DIR";

export interface TransactionalEmailFromEnvOptions {
  readonly logger?: EmailLogger;
}

export function transactionalEmailFromEnv(env: EmailEnv = process.env, options: TransactionalEmailFromEnvOptions = {}): TransactionalEmail | null {
  const choice = transactionalEmailProviderOf(env);
  if (choice === null) return null;

  if (choice === "resend") {
    const resend = readResendConfig(env);
    if (resend.status !== "complete") return null;
    return resendTransactionalEmailProvider({
      config: resend.config,
      env,
      ...(options.logger ? { logger: options.logger } : {}),
    });
  }

  const smtp = readSmtpConfig(env);
  if (smtp.status === "complete") {
    return smtpTransactionalEmailProvider({
      config: smtp.config,
      env,
      ...(options.logger ? { logger: options.logger } : {}),
    });
  }
  // A partial or malformed SMTP config fails closed: never the fake, never a
  // throw. Only a fully absent SMTP env falls through to today's behavior.
  if (smtp.status === "invalid") return null;

  if ((env["DATA_BACKEND"] ?? "").trim() === "postgres") return null;
  const dir = env[OUTBOX_DIR_ENV]?.trim();
  return fakeTransactionalEmailProvider({
    env,
    ...(options.logger ? { logger: options.logger } : {}),
    ...(dir ? { outbox: { dir } } : {}),
  });
}

export interface LiveSmtpOptions {
  readonly logger?: EmailLogger;
  /** Called after the SMTP host accepts a send. See `SmtpEmailOptions.onAccepted`. */
  readonly onAccepted?: (receipt: SmtpReceipt) => void;
  /** Test seam only: production builds the nodemailer transport from the config. */
  readonly transport?: SmtpTransport;
}

/**
 * The live SMTP adapter and nothing else, for the operator's photo-link proof
 * (issue #66, U2 and U7). Unlike `transactionalEmailFromEnv` it never returns
 * the outbox fake, in any backend: a proof that a message was delivered cannot
 * come from a file. Absent or partial SMTP config is a refusal with a reason
 * that names variables, never a value. It refuses too unless the switch
 * (`TRANSACTIONAL_EMAIL_PROVIDER`) selects SMTP, so the proof always goes
 * through the sender production would use; a Resend proof is not built here.
 */
export function liveSmtpEmailFromEnv(
  env: EmailEnv = process.env,
  options: LiveSmtpOptions = {},
): { readonly status: "ready"; readonly email: TransactionalEmail } | { readonly status: "refused"; readonly reason: string } {
  const choice = transactionalEmailProviderOf(env);
  if (choice !== "smtp") {
    return {
      status: "refused",
      reason: `TRANSACTIONAL_EMAIL_PROVIDER selects ${choice ?? "no valid provider"}, not smtp, and this proof sends through SMTP only`,
    };
  }
  const smtp = readSmtpConfig(env);
  if (smtp.status === "absent") return { status: "refused", reason: "no NORTHLIGHT_SMTP_ variable is set, so there is no live sender" };
  if (smtp.status === "invalid") return { status: "refused", reason: smtp.reason };
  return {
    status: "ready",
    email: smtpTransactionalEmailProvider({
      config: smtp.config,
      env,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.onAccepted ? { onAccepted: options.onAccepted } : {}),
      ...(options.transport ? { transport: options.transport } : {}),
    }),
  };
}
