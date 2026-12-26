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
  type SiteRebuiltEmailData,
  type PreviewLinkEmailData,
  type StockPhotoRemovedEmailData,
  type StockWithdrawReason,
  type StockRemovedPositionId,
  STOCK_WITHDRAW_REASONS,
  STOCK_REMOVED_POSITION_LINES,
  isStockWithdrawReason,
  isStockRemovedPositionId,
  WATCHED_REPLY_TO_ENV,
  watchedReplyToOf,
  TRANSACTIONAL_FROM_ADDRESS,
  TRANSACTIONAL_FROM_DISPLAY_NAME,
  type SubscriptionPausedByOperatorEmailData,
  type SubscriptionCanceledByOperatorEmailData,
  type ReplyToEmailMessage,
  type OperatorPauseReason,
  type OperatorCancelReason,
  type OperatorPlanChangeReason,
  OPERATOR_PAUSE_REASONS,
  OPERATOR_CANCEL_REASONS,
  OPERATOR_PLAN_CHANGE_REASONS,
  isOperatorPauseReason,
  isOperatorCancelReason,
  isOperatorPlanChangeReason,
  isEmailTemplateName,
  isSingleAddress,
  requiresReplyTo,
  type OpsAlertData,
  type OpsAlertRow,
  type OpsAlertPayload,
  type OwnerLedgerAlertData,
  type OwnerLedgerAlertVersion,
  OPS_ALERT_TO_ENV,
  OPS_ALERT_MAX_ROWS,
  opsAlertRecipient,
  buildOpsAlert,
  buildOwnerLedgerAlert,
  type LeadPurgeAlertData,
  buildLeadPurgeAlert,
  type DuplicateCheckoutAlertData,
  buildDuplicateCheckoutAlert,
  type ProductionErrorAlertData,
  type ProductionErrorFailure,
  PRODUCTION_ERROR_FAILURES,
  buildProductionErrorAlert,
  type IntakeReceivedAlertData,
  buildIntakeReceivedAlert,
  type OtherRequestReceivedAlertData,
  buildOtherRequestReceivedAlert,
  type IntakePurgeAlertData,
  buildIntakePurgeAlert,
  type TakedownOverdueAlertData,
  type TakedownOverdueRow,
  buildTakedownOverdueAlert,
  type GbpRemovalPendingAlertData,
  type GbpRemovalPendingRow,
  type GbpRemovalCause,
  buildGbpRemovalPendingAlert,
  type SmsUsageSpikeAlertData,
  buildSmsUsageSpikeAlert,
  type LeadReceivedEmailData,
  type CalendarAttachment,
  type QuarterlyCallEmailData,
  type QuarterlyRefreshEmailData,
} from "./templates";

export {
  LEAD_RECEIVED_VERSION,
  LEAD_RECEIVED_APPROVED,
  LEAD_RECEIVED_ACCOUNT_PATH,
  LEAD_RECEIVED_FIRST_LINE,
  LEAD_RECEIVED_SUBJECT,
  LEAD_RECEIVED_LINES,
  LEAD_RECEIVED_REQUEST_LIST_LIVE,
  defang,
  leadReceivedCopy,
  buildLeadReceivedEmail,
  sendLeadReceivedEmail,
  type LeadReceivedFacts,
  type LeadReceivedInput,
} from "./lead-received";

export { GBP_CHANGE_NOTICE_APPROVED, gbpChangeNoticeProblemOf, type GbpChangeNoticeEmailData } from "./gbp-change-notice";
export { REVIEW_REPLY_POSTED_NOTICE_APPROVED, reviewReplyPostedProblemOf, type ReviewReplyPostedEmailData } from "./review-reply-posted";
export { REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED, reviewReplyUnconfirmedProblemOf, type ReviewReplyUnconfirmedEmailData } from "./review-reply-unconfirmed";

export {
  SHOP_ORDER_EMAIL_APPROVED,
  SHOP_ORDER_LINES,
  SHOP_ORDER_VERSION,
  buildShopOrderEmail,
  isOrderLinkOnly,
  sendShopOrderEmail,
  shopOrderFactsProblem,
  shopOrderPaidCopy,
  shopOrderProblemOf,
  type ShopOrderFacts,
  type ShopOrderInput,
  type ShopOrderMessage,
} from "./shop-order";

export { START_RECEIVED_SUBJECT, START_RECEIVED_TEXT, buildStartReceivedEmail, startReceivedProblemOf, type StartReceivedEmailData } from "./start-received";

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

export { SUPPORT_INBOX, supportReplyToOf } from "./support-inbox";

export { sendProblemOf, replyToProblemOf, stockPhotoRemovedProblemOf, leadReceivedProblemOf, type SendProblem } from "./validate";

export {
  STOCK_REMOVED_NOTICE_APPROVED,
  STOCK_PHOTO_REMOVED_VERSION,
  STOCK_PHOTO_REMOVED_V1,
  stockPhotoRemovedBlockLines,
  stockPhotoRemovedCopy,
  buildStockPhotoRemovedEmail,
  type StockPhotoRemovedInput,
  type StockPhotoRemovedPhoto,
  type StockPhotoRemovedOptions,
  type StockPhotoRemovedMessage,
  type StockPhotoRemovedCopyFacts,
  type StockPhotoRemovedCopy,
} from "./stock-removed";

export {
  smtpTransactionalEmailProvider,
  transactionalMailOf,
  readSmtpConfig,
  renderMail,
  classifyTransportError,
  SMTP_HOST_ENV,
  SMTP_PORT_ENV,
  SMTP_SECURE_ENV,
  SMTP_USER_ENV,
  SMTP_PASS_ENV,
  SMTP_FROM_ENV,
  SMTP_ENV_NAMES,
  type SmtpConfig,
  type SmtpConfigResult,
  type SmtpEmailOptions,
  type SmtpMail,
  type SmtpTransport,
} from "./smtp";

export {
  resendTransactionalEmailProvider,
  readResendConfig,
  resendBodyOf,
  RESEND_API_KEY_ENV,
  RESEND_API_URL,
  type ResendConfig,
  type ResendConfigResult,
  type ResendEmailBody,
  type ResendEmailOptions,
  type ResendFetch,
} from "./resend";

export {
  transactionalEmailFromEnv,
  transactionalEmailProviderOf,
  transactionalSenderStatusOf,
  OUTBOX_DIR_ENV,
  TRANSACTIONAL_EMAIL_PROVIDER_ENV,
  type EmailEnv,
  type TransactionalEmailFromEnvOptions,
  type TransactionalEmailProviderChoice,
  type TransactionalSenderStatus,
} from "./select";
