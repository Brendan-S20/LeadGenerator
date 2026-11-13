/**
 * Public surface of the Meta adapter (issue #179). ADR-0005: this directory
 * is the only place that talks to Facebook Login or the Graph API.
 */
export { MetaError, isMetaError, kindForGraphError, type MetaErrorKind } from "./errors";
export {
  META_APP_ID_ENV,
  META_APP_SECRET_ENV,
  META_GRAPH_BASE,
  META_GRAPH_VERSION,
  META_INSTAGRAM_PERMISSIONS,
  META_LOGIN_CONFIG_ID_ENV,
  META_LOGIN_URL,
  META_PAGE_PERMISSIONS,
  META_REQUESTED_PERMISSIONS,
  META_REVIEWED_PERMISSIONS,
  checkRedirectUri,
  metaLoginUrl,
  readMetaAppConfig,
  type MetaAppConfig,
} from "./oauth";
export { INSTAGRAM_CAPTION_MAX, META_MESSAGE_MAX, PAGE_LIST_FIELDS, httpMetaProvider, type MetaPublished, type HttpMetaOptions, type MetaInstagramAccount, type MetaPageChoice, type MetaProvider, type MetaUserToken } from "./graph";
export { FAKE_APP, fakeMetaProvider, type FakeMeta, type FakeMetaPage, type FakeMetaPost } from "./fake";
export { SOCIAL_TOKEN_KEY_ENV, openPageToken, readSocialTokenKey, sealPageToken } from "./token-seal";
