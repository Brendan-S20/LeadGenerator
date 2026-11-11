import { z } from "zod";
import { MetaError, kindForGraphError } from "./errors";
import { META_GRAPH_BASE, checkRedirectUri, metaLoginUrl, type MetaAppConfig } from "./oauth";

/**
 * The live Meta adapter (issue #179), over `fetch`: the code exchange, the
 * long-lived token, the owner's Pages with their linked Instagram
 * professional accounts, and the check that a stored Page token still works.
 *
 * Every response is parsed with zod; a 2xx body that does not parse is a
 * `bad_response`, never a partial result. Tokens travel in the Authorization
 * header, never in a URL, except on the code exchange, where Meta's reference
 * takes the code and the app secret as query parameters. No URL, body or
 * token reaches an error message.
 *
 * Not called by anything that runs today: the callers sit behind
 * `SOCIAL_POSTING_LIVE`, which is false, and the app is unpublished.
 */

export interface MetaInstagramAccount {
  readonly id: string;
  readonly username: string;
}

/** One Page the owner may connect. `pageToken` is long-lived when the user token was (it does not expire on its own). */
export interface MetaPageChoice {
  readonly pageId: string;
  readonly name: string;
  readonly pageToken: string;
  readonly instagram: MetaInstagramAccount | null;
}

export interface MetaUserToken {
  readonly userToken: string;
  /** Null when Meta reports no expiry. */
  readonly expiresAt: Date | null;
}

export interface MetaProvider {
  /** The login dialog, or null while the app is not configured. */
  loginUrl(args: { redirectUri: string; state: string }): string | null;
  /** The callback's code for a short-lived user token. */
  exchangeLoginCode(code: string, redirectUri: string): Promise<MetaUserToken>;
  /** A short-lived user token for a long-lived one (about 60 days). */
  extendUserToken(userToken: string): Promise<MetaUserToken>;
  /** The permissions this user granted the app, `granted` only. */
  grantedPermissions(userToken: string): Promise<string[]>;
  /** The Pages this user manages, each with its Page token and linked Instagram professional account. */
  listPages(userToken: string): Promise<MetaPageChoice[]>;
  /** Resolves when the Page token still reads its own Page; throws `unauthorized` when it no longer does. */
  checkPageToken(pageToken: string, pageId: string): Promise<void>;
}

export interface HttpMetaOptions {
  readonly config: MetaAppConfig | null;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
}

const ID = /^\d{1,32}$/;

const TokenBody = z.object({ access_token: z.string().min(1), expires_in: z.number().int().positive().optional() }).passthrough();
const Permissions = z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() }).passthrough()).default([]) }).passthrough();
const Pages = z
  .object({
    data: z
      .array(
        z
          .object({
            id: z.string().regex(ID),
            name: z.string().default(""),
            access_token: z.string().min(1),
            instagram_business_account: z.object({ id: z.string().regex(ID), username: z.string().optional() }).passthrough().optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();
const PageSelf = z.object({ id: z.string() }).passthrough();
const GraphError = z.object({ error: z.object({ code: z.number().optional() }).passthrough().optional() }).passthrough();

export const PAGE_LIST_FIELDS = "id,name,access_token,instagram_business_account{id,username}";

export function httpMetaProvider(options: HttpMetaOptions): MetaProvider {
  const doFetch = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());

  function config(): MetaAppConfig {
    if (!options.config) throw new MetaError("invalid_request", "the Meta app is not configured");
    return options.config;
  }

  async function call<S extends z.ZodTypeAny>(url: string, schema: S, token: string | null): Promise<z.output<S>> {
    let response: Response;
    try {
      response = await doFetch(url, { method: "GET", headers: token ? { authorization: `Bearer ${token}` } : {} });
    } catch {
      throw new MetaError("unavailable", "the Graph API did not answer");
    }
    const raw: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const code = GraphError.safeParse(raw ?? {});
      throw new MetaError(kindForGraphError(response.status, code.success ? code.data.error?.code : undefined), `the Graph API answered ${response.status}`, response.status);
    }
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) throw new MetaError("bad_response", "the Graph API answered with an unexpected shape");
    return parsed.data as z.output<S>;
  }

  function userToken(body: z.output<typeof TokenBody>): MetaUserToken {
    return { userToken: body.access_token, expiresAt: body.expires_in ? new Date(now().getTime() + body.expires_in * 1000) : null };
  }

  return {
    loginUrl(args) {
      return options.config ? metaLoginUrl(options.config, args) : null;
    },

    async exchangeLoginCode(code, redirectUri) {
      if (!code || code.length > 2048 || !/^[A-Za-z0-9._~#-]+$/.test(code)) throw new MetaError("invalid_request", "code is missing or malformed");
      const c = config();
      const url = new URL(`${META_GRAPH_BASE}/oauth/access_token`);
      url.searchParams.set("client_id", c.appId);
      url.searchParams.set("client_secret", c.appSecret);
      url.searchParams.set("redirect_uri", checkRedirectUri(redirectUri));
      url.searchParams.set("code", code);
      return userToken(await call(url.toString(), TokenBody, null));
    },

    async extendUserToken(token) {
      if (!token) throw new MetaError("invalid_request", "user token is missing");
      const c = config();
      const url = new URL(`${META_GRAPH_BASE}/oauth/access_token`);
      url.searchParams.set("grant_type", "fb_exchange_token");
      url.searchParams.set("client_id", c.appId);
      url.searchParams.set("client_secret", c.appSecret);
      url.searchParams.set("fb_exchange_token", token);
      return userToken(await call(url.toString(), TokenBody, null));
    },

    async grantedPermissions(token) {
      if (!token) throw new MetaError("invalid_request", "user token is missing");
      const body = await call(`${META_GRAPH_BASE}/me/permissions`, Permissions, token);
      return body.data.filter((p) => p.status === "granted").map((p) => p.permission);
    },

    async listPages(token) {
      if (!token) throw new MetaError("invalid_request", "user token is missing");
      const body = await call(`${META_GRAPH_BASE}/me/accounts?fields=${encodeURIComponent(PAGE_LIST_FIELDS)}&limit=100`, Pages, token);
      return body.data.map((p) => ({
        pageId: p.id,
        name: p.name.trim(),
        pageToken: p.access_token,
        instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, username: (p.instagram_business_account.username ?? "").trim() } : null,
      }));
    },

    async checkPageToken(pageToken, pageId) {
      if (!pageToken) throw new MetaError("invalid_request", "page token is missing");
      if (!ID.test(pageId)) throw new MetaError("invalid_request", "pageId must be numeric");
      const body = await call(`${META_GRAPH_BASE}/${pageId}?fields=id`, PageSelf, pageToken);
      if (body.id !== pageId) throw new MetaError("bad_response", "the Page token answered for a different Page");
    },
  };
}
