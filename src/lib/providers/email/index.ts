/**
 * Public surface of the transactional email adapter. `TransactionalEmail`
 * itself lives in `../types` and reaches a caller through `@/lib/providers`,
 * the same split `places/index.ts` uses for `PlacesProvider`.
 *
 * Transactional only, INV-8. Nothing here, nothing importable from here, and
 * nothing added to `./templates.ts` may serve a cold-outreach send; that is a
 * different type (`OutboundEmailProvider`, `../outbound/`) behind a different
 * provider entirely.
 */

export {
  type EmailMessage,
  type EmailTemplateName,
  type MagicLinkData,
  type ReceiptData,
  type SubscriptionCanceledData,
  type PhotoLinkEmailData,
  type PhotosUpEmailData,
  type ReplyToEmailMessage,
  isEmailTemplateName,
  isSingleAddress,
  requiresReplyTo,
} from "./templates";

export { EmailError, isEmailError, isRetryable, type EmailErrorKind, type EmailErrorOptions } from "./errors";

export {
  defaultEmailLogger,
  silentEmailLogger,
  domainOf,
  type EmailLogger,
  type EmailLogRecord,
  type EmailOutcome,
} from "./log";

export { DEFAULT_OUTBOX_DIR, writeOutbox, type OutboxOptions, type OutboxRecord } from "./outbox";

export { fakeTransactionalEmailProvider, type FakeEmailOptions } from "./fake";

export { transactionalEmailFromEnv, OUTBOX_DIR_ENV, type EmailEnv, type TransactionalEmailFromEnvOptions } from "./select";
