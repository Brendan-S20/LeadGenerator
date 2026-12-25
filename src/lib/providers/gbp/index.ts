/**
 * Public surface of the Business Profile adapter (issue #64). ADR-0005: this
 * directory is the only place that talks to Google's Business Profile APIs.
 */
export {
  ACCOUNT_MANAGEMENT_BASE,
  GBP_MANAGER_ACCOUNT_ENV,
  GBP_MANAGER_EMAIL_ENV,
  GBP_MANAGER_REFRESH_TOKEN_ENV,
  httpGbpManagerProvider,
  managerAccessToken,
  managerInviteEmail,
  readManagerAccount,
  type GbpAdminRole,
  type GbpInvitation,
  type GbpLocationAdmin,
  type GbpManagedLocation,
  type GbpManagerProvider,
} from "./account-management";
export { fakeGbpManagerProvider, type FakeGbpManager } from "./fake-manager";
export { httpGbpProvider, localPostBody, profilePatchBody, ANONYMOUS_REVIEWER, LOCATION_READ_MASK, POST_LIMITS, REVIEW_PAGE_SIZE, type HttpGbpOptions } from "./http";
export { fakeGbpProvider, type FakeGbp, type FakeGbpWrite } from "./fake";
export { GbpError, definitelyNotWritten, isGbpError, type GbpErrorKind } from "./errors";
export { normalizeHours, hoursToPeriods, periodsToHours } from "./hours";
export {
  GBP_SCOPE,
  authorizationUrl,
  exchangeCode,
  readOAuthConfig,
  refreshAccessToken,
  revokeToken,
  type GbpOAuthConfig,
  type GbpTokens,
} from "./oauth";
export { GBP_TOKEN_KEY_ENV, decryptToken, encryptToken, readTokenKey } from "./token-crypto";
export {
  PROFILE_FIELD_LABEL,
  hoursLine,
  pendingFieldsFrom,
  planProfileSync,
  showsOnProfile,
  type ProfileChange,
  type Fingerprint,
  type RestoreOptions,
  type ProfileField,
  type ProfileSyncPlan,
  type SkipReason,
} from "./profile-sync";
