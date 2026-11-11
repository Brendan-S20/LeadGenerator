import { MetaError } from "./errors";

/**
 * Facebook Login for Business (issue #179): the app's identity, the
 * permissions it asks for, and the login dialog URL.
 *
 * The CustomerReady Meta app is 1681049443552293 (unpublished, test mode,
 * under The North Consulting's business portfolio). Its id and secret are
 * environment secrets, never in the repo. `META_LOGIN_CONFIG_ID` is the
 * Facebook Login for Business configuration made in the app dashboard; when
 * set, the dialog is called with `config_id` and no `scope`, as Meta's
 * reference asks. Without one the dialog is called with `scope` so a test
 * user on the unpublished app can still grant the permissions.
 *
 * Every call takes `fetchImpl`, so the tests run against a mock and no test
 * reaches Meta.
 */

export const META_GRAPH_VERSION = "v21.0";
export const META_LOGIN_URL = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;
export const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

/** Page posting. `pages_show_list` needs no review and is what lists the Pages the owner can pick from. */
export const META_PAGE_PERMISSIONS = ["pages_show_list", "pages_manage_posts", "pages_read_engagement"] as const;
/** Instagram content publishing through the Page's linked professional account. */
export const META_INSTAGRAM_PERMISSIONS = ["instagram_basic", "instagram_content_publish"] as const;
/** Every permission the login asks for. Nothing else is requested. */
export const META_REQUESTED_PERMISSIONS: readonly string[] = [...META_PAGE_PERMISSIONS, ...META_INSTAGRAM_PERMISSIONS];
/** The four that need App Review before anyone outside the app's roles can grant them. */
export const META_REVIEWED_PERMISSIONS: readonly string[] = ["pages_manage_posts", "pages_read_engagement", "instagram_basic", "instagram_content_publish"];

export const META_APP_ID_ENV = "META_APP_ID";
export const META_APP_SECRET_ENV = "META_APP_SECRET";
export const META_LOGIN_CONFIG_ID_ENV = "META_LOGIN_CONFIG_ID";

export interface MetaAppConfig {
  readonly appId: string;
  readonly appSecret: string;
  readonly configId: string | null;
}

/** Reads the app's identity. Throws naming only the variable when one is missing. Null when neither is set, so a caller can show "not configured". */
export function readMetaAppConfig(env: Readonly<Record<string, string | undefined>> = process.env): MetaAppConfig | null {
  const appId = (env[META_APP_ID_ENV] ?? "").trim();
  const appSecret = (env[META_APP_SECRET_ENV] ?? "").trim();
  if (!appId && !appSecret) return null;
  if (!/^\d{5,32}$/.test(appId)) throw new MetaError("invalid_request", `${META_APP_ID_ENV} must be the numeric app id`);
  if (!appSecret) throw new MetaError("invalid_request", `${META_APP_SECRET_ENV} is not set`);
  const configId = (env[META_LOGIN_CONFIG_ID_ENV] ?? "").trim();
  if (configId && !/^\d{5,32}$/.test(configId)) throw new MetaError("invalid_request", `${META_LOGIN_CONFIG_ID_ENV} must be numeric`);
  return { appId, appSecret, configId: configId || null };
}

export function checkRedirectUri(uri: string): string {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new MetaError("invalid_request", "redirectUri must be an absolute URL");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new MetaError("invalid_request", "redirectUri must be https");
  if (url.search || url.hash) throw new MetaError("invalid_request", "redirectUri carries no query or fragment");
  return url.toString();
}

export const STATE_SHAPE = /^[A-Za-z0-9._~-]{16,512}$/;

/** The login dialog URL. `state` is the caller's single-use value, bound to the owner's session cookie by the callback. */
export function metaLoginUrl(config: MetaAppConfig, args: { redirectUri: string; state: string }): string {
  if (!STATE_SHAPE.test(args.state)) throw new MetaError("invalid_request", "state must be 16 to 512 URL-safe characters");
  const url = new URL(META_LOGIN_URL);
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("redirect_uri", checkRedirectUri(args.redirectUri));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", args.state);
  if (config.configId) url.searchParams.set("config_id", config.configId);
  else url.searchParams.set("scope", META_REQUESTED_PERMISSIONS.join(","));
  return url.toString();
}
