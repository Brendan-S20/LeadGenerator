/**
 * Which transactional email provider this process may hand a customer's mail
 * to. INV-8 (transactional only), INV-2 (a customer is told within 48 hours,
 * and `action_log.notified_at` records when).
 *
 * THERE IS NO LIVE ADAPTER YET. The only `TransactionalEmail` in this tree is
 * `fakeTransactionalEmailProvider`, which writes a JSON file to the dev
 * outbox and delivers nothing. That is right for development and tests and
 * wrong for a real owner: a send that lands in a file resolves exactly like a
 * delivered one, so a caller would print "emailed" and stamp INV-2's
 * `notified_at` on an owner who was never told. So:
 *
 *   DATA_BACKEND=postgres   null. The database backend is where real
 *                           customers live (ADR-0017), and no provider here
 *                           can reach them. Every caller already treats null
 *                           as "no email can be sent", never as "skip it".
 *   anything else (files)   the outbox fake, writing to NORTHLIGHT_OUTBOX_DIR
 *                           when set (the directory `/ops/outbox` reads),
 *                           else `data/outbox/`.
 *
 * The live adapter that lands here is the SMTP one (`./smtp`, nodemailer,
 * Google Workspace app-password SMTP on the transactional sending domain,
 * never the outbound one). It is selected the moment the `NORTHLIGHT_SMTP_*`
 * env is fully present, in any backend, so it is drop-in the day Brendan has a
 * Workspace mailbox. Until then the SMTP env is absent and nothing changes:
 *
 *   SMTP env complete       the SMTP adapter, sending real mail.
 *   SMTP env partial or     null. A half-set or malformed SMTP config fails
 *     malformed             closed rather than swap silently to the fake's
 *                           file "delivery", which would resolve like a real
 *                           send and stamp INV-2's notified_at on an owner who
 *                           was never told. `readSmtpConfig` never throws, so a
 *                           build with a partial env still builds.
 *   SMTP env absent:
 *     DATA_BACKEND=postgres null. The database backend is where real customers
 *                           live (ADR-0017), and until SMTP is set no adapter
 *                           can reach them. Callers treat null as "no email can
 *                           be sent", never as "skip it".
 *     anything else (files) the outbox fake, writing to NORTHLIGHT_OUTBOX_DIR
 *                           when set (the directory `/ops/outbox` reads), else
 *                           `data/outbox/`.
 *
 * With the SMTP env unset this is byte-for-byte the prior behavior. Resolved
 * per call, never at import, so a build needs no key.
 *
 * Deliberately not `providers().email`: the owner photo emails are composed
 * inside the promote, whose import closure must not reach the provider
 * registry a model is fetched from (`src/app/_lib/photos/closure.test.ts`).
 */

import type { TransactionalEmail } from "../types";
import { fakeTransactionalEmailProvider } from "./fake";
import { readSmtpConfig, smtpTransactionalEmailProvider, type SmtpReceipt, type SmtpTransport } from "./smtp";
import type { EmailLogger } from "./log";

export type EmailEnv = Readonly<Record<string, string | undefined>>;

export const OUTBOX_DIR_ENV = "NORTHLIGHT_OUTBOX_DIR";

export interface TransactionalEmailFromEnvOptions {
  readonly logger?: EmailLogger;
}

export function transactionalEmailFromEnv(env: EmailEnv = process.env, options: TransactionalEmailFromEnvOptions = {}): TransactionalEmail | null {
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
 * that names variables, never a value.
 */
export function liveSmtpEmailFromEnv(
  env: EmailEnv = process.env,
  options: LiveSmtpOptions = {},
): { readonly status: "ready"; readonly email: TransactionalEmail } | { readonly status: "refused"; readonly reason: string } {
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
