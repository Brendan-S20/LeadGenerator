/**
 * Public surface of the outbound (cold) email provider. INV-8, INV-25.
 *
 * INV-8 SEPARATION, ABSOLUTE. `providers/outbound/` and `providers/email/`
 * are separate trees for separate systems. Neither imports the other. No
 * cold template ever lands in `email/`; no transactional template ever lands
 * here. `separation.test.ts` greps both import graphs and fails the suite on
 * a crossing, and fails any non-test module outside this directory that
 * imports both trees.
 *
 * How a send happens, and the only way it can:
 *   const message = await composeOutbound({ template, to, data }, deps);
 *   const result = await provider.send({ message, recipientSource, prospect: record });
 *   (`record` is read from the store for this prospect and carries a boolean
 *   `sample`; never a literal, which `send-sites.test.ts` refuses, O-SG1)
 *   if (!result.sent) { ...the address is suppressed; record it, move on }
 *
 * Deliberately NOT exported: `createOutboundEmailProvider` and
 * `OutboundTransport`. Adapters are built inside this directory, always
 * behind the shared send path that owns the suppression check.
 */

export {
  RECIPIENT_SOURCES,
  isRecipientSource,
  type CopyStatus,
  type OutboundEmailProvider,
  type OutboundMessage,
  type OutboundProspect,
  type OutboundSendArgs,
  type OutboundSendResult,
  type RecipientSource,
  type RequiredFooter,
  type SenderIdentity,
  type SuppressionGate,
} from "./types";

export { normalizeEmail } from "./normalize";

export { checkReviewLink, composeOutbound, readPostalAddress, POSTAL_ADDRESS_ENV, type ComposeDeps } from "./compose";

export {
  AD_DISCLOSURE,
  OUTBOUND_TEMPLATE_NAMES,
  isOutboundTemplateName,
  type OutboundTemplateInput,
  type OutboundTemplateName,
  type PreviewInviteData,
  type ReviewRequestData,
} from "./templates";

export {
  UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_ADDRESS_PARAM,
  UNSUBSCRIBE_TOKEN_PARAM,
  buildUnsubscribeUrl,
  readUnsubscribeParams,
} from "./unsubscribe";

export { OutboundError, isOutboundError, isRetryable, type OutboundErrorKind, type OutboundErrorOptions } from "./errors";

export {
  defaultOutboundLogger,
  silentOutboundLogger,
  outboundDomainOf,
  type OutboundLogger,
  type OutboundLogRecord,
  type OutboundOutcome,
} from "./log";

// The writer stays private to the fake transport; a caller reads the outbox, never writes it.
export { DEFAULT_OUTBOUND_OUTBOX_DIR, type OutboundOutboxOptions, type OutboundOutboxRecord } from "./outbox";

export { fakeOutboundEmailProvider, type FakeOutboundOptions } from "./fake";

export {
  readReviewSmtpConfig,
  smtpOutboundEmailProvider,
  REVIEW_PROVIDER_ENV,
  REVIEW_SMTP_HOST_ENV,
  REVIEW_SMTP_PORT_ENV,
  REVIEW_SMTP_USER_ENV,
  REVIEW_SMTP_PASS_ENV,
  type ReviewSmtpClient,
  type ReviewSmtpConfig,
  type ReviewSmtpMail,
  type ReviewSmtpSeam,
} from "./smtp";
