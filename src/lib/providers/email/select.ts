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
 * When a live adapter lands (Resend, on the transactional sending domain,
 * never the outbound one), it is selected here for postgres, behind its own
 * key, and this comment changes with it. Resolved per call, never at import,
 * so a build needs no key.
 *
 * Deliberately not `providers().email`: the owner photo emails are composed
 * inside the promote, whose import closure must not reach the provider
 * registry a model is fetched from (`src/app/_lib/photos/closure.test.ts`).
 */

import type { TransactionalEmail } from "../types";
import { fakeTransactionalEmailProvider } from "./fake";
import type { EmailLogger } from "./log";

export type EmailEnv = Readonly<Record<string, string | undefined>>;

export const OUTBOX_DIR_ENV = "NORTHLIGHT_OUTBOX_DIR";

export interface TransactionalEmailFromEnvOptions {
  readonly logger?: EmailLogger;
}

export function transactionalEmailFromEnv(env: EmailEnv = process.env, options: TransactionalEmailFromEnvOptions = {}): TransactionalEmail | null {
  if ((env["DATA_BACKEND"] ?? "").trim() === "postgres") return null;
  const dir = env[OUTBOX_DIR_ENV]?.trim();
  return fakeTransactionalEmailProvider({
    ...(options.logger ? { logger: options.logger } : {}),
    ...(dir ? { outbox: { dir } } : {}),
  });
}
