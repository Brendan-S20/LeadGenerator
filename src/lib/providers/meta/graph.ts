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
  /**
   * Publishes one post to the Page (issue #180): a photo post with the text as
   * its caption when `photoUrl` is given, else a text post with the link. The
   * caller has the owner's approval (or the business's auto-post setting) and
   * a live `posts` grant before it calls this.
   */
  publishPagePost(args: { pageToken: string; pageId: string; message: string; link?: string; photoUrl?: string }): Promise<MetaPublished>;
  /**
   * Publishes one photo post to the Page's linked Instagram professional
   * account: a media container, then `media_publish`. Instagram takes no post
   * without an image, so `photoUrl` is required.
   */
  publishInstagramPhoto(args: { pageToken: string; igAccountId: string; caption: string; photoUrl: string }): Promise<MetaPublished>;
  /**
   * The Page's own post with exactly this text, published at or after
   * `since`, or null. Meta takes no idempotency key, so a retry after a send
   * whose outcome was lost asks this first and never posts twice.
   */
  findPagePost(args: { pageToken: string; pageId: string; message: string; since: Date }): Promise<MetaPublished | null>;
  /** The Instagram account's post with exactly this caption, at or after `since`, or null. */
  findInstagramPost(args: { pageToken: string; igAccountId: string; caption: string; since: Date }): Promise<MetaPublished | null>;
}

/** What a publish returns: Meta's id for the new post, and its public address when Meta gives one. */
export interface MetaPublished {
  readonly id: string;
  readonly url: string | null;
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
const Created = z.object({ id: z.string().regex(/^[0-9_]{1,80}$/), post_id: z.string().regex(/^[0-9_]{1,80}$/).optional() }).passthrough();
const Permalink = z.object({ permalink: z.string().url().optional() }).passthrough();
const FeedPage = z
  .object({ data: z.array(z.object({ id: z.string(), message: z.string().optional(), created_time: z.string().optional(), permalink_url: z.string().url().optional() }).passthrough()).default([]) })
  .passthrough();
const MediaPage = z
  .object({ data: z.array(z.object({ id: z.string(), caption: z.string().optional(), timestamp: z.string().optional(), permalink: z.string().url().optional() }).passthrough()).default([]) })
  .passthrough();
/** Meta's created times ("2026-11-11T15:00:00+0000") as a Date, or null. */
const metaTime = (t: string | undefined) => {
  const at = t ? Date.parse(t.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : NaN;
  return Number.isNaN(at) ? null : at;
};
/** A minute of slack for the two clocks. */
const SINCE_SLACK_MS = 60_000;

/** Facebook's text limit is far above ours; these are the adapter's own ceilings, checked before any request. */
export const META_MESSAGE_MAX = 5000;
export const INSTAGRAM_CAPTION_MAX = 2200;

function httpsUrl(value: string | undefined, what: string): string | undefined {
  if (value === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MetaError("invalid_request", `${what} must be an https URL`);
  }
  if (url.protocol !== "https:") throw new MetaError("invalid_request", `${what} must be an https URL`);
  return url.toString();
}
const GraphError = z.object({ error: z.object({ code: z.number().optional() }).passthrough().optional() }).passthrough();

export const PAGE_LIST_FIELDS = "id,name,access_token,instagram_business_account{id,username}";

export function httpMetaProvider(options: HttpMetaOptions): MetaProvider {
  const doFetch = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());

  function config(): MetaAppConfig {
    if (!options.config) throw new MetaError("invalid_request", "the Meta app is not configured");
    return options.config;
  }

  async function call<S extends z.ZodTypeAny>(url: string, schema: S, token: string | null, form?: Record<string, string>): Promise<z.output<S>> {
    let response: Response;
    try {
      const auth: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
      response = form
        ? await doFetch(url, { method: "POST", headers: { ...auth, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() })
        : await doFetch(url, { method: "GET", headers: auth });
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

    async publishPagePost(args) {
      if (!args.pageToken) throw new MetaError("invalid_request", "page token is missing");
      if (!ID.test(args.pageId)) throw new MetaError("invalid_request", "pageId must be numeric");
      const message = args.message.trim();
      if (!message || message.length > META_MESSAGE_MAX) throw new MetaError("invalid_request", "message is empty or too long");
      const link = httpsUrl(args.link, "link");
      const photo = httpsUrl(args.photoUrl, "photoUrl");
      if (photo) {
        // /photos takes no link field. The caption is the approved text exactly; a link is there only if the owner left it in.
        const body = await call(`${META_GRAPH_BASE}/${args.pageId}/photos`, Created, args.pageToken, { url: photo, caption: message, published: "true" });
        const id = body.post_id ?? body.id;
        return { id, url: `https://www.facebook.com/${id}` };
      }
      const body = await call(`${META_GRAPH_BASE}/${args.pageId}/feed`, Created, args.pageToken, link ? { message, link } : { message });
      return { id: body.id, url: `https://www.facebook.com/${body.id}` };
    },

    async publishInstagramPhoto(args) {
      if (!args.pageToken) throw new MetaError("invalid_request", "page token is missing");
      if (!ID.test(args.igAccountId)) throw new MetaError("invalid_request", "igAccountId must be numeric");
      const caption = args.caption.trim();
      if (caption.length > INSTAGRAM_CAPTION_MAX) throw new MetaError("invalid_request", "caption is too long");
      const photo = httpsUrl(args.photoUrl, "photoUrl");
      if (!photo) throw new MetaError("invalid_request", "Instagram needs a photo");
      const container = await call(`${META_GRAPH_BASE}/${args.igAccountId}/media`, Created, args.pageToken, { image_url: photo, caption });
      const published = await call(`${META_GRAPH_BASE}/${args.igAccountId}/media_publish`, Created, args.pageToken, { creation_id: container.id });
      // The permalink is a convenience for the history list; a failed read leaves it null and the post stands.
      let url: string | null = null;
      try {
        url = (await call(`${META_GRAPH_BASE}/${published.id}?fields=permalink`, Permalink, args.pageToken)).permalink ?? null;
      } catch {
        url = null;
      }
      return { id: published.id, url };
    },

    async findPagePost(args) {
      if (!args.pageToken) throw new MetaError("invalid_request", "page token is missing");
      if (!ID.test(args.pageId)) throw new MetaError("invalid_request", "pageId must be numeric");
      const since = Math.floor((args.since.getTime() - SINCE_SLACK_MS) / 1000);
      const body = await call(`${META_GRAPH_BASE}/${args.pageId}/published_posts?fields=id,message,created_time,permalink_url&since=${since}&limit=25`, FeedPage, args.pageToken);
      const want = args.message.trim();
      const hit = body.data.find((p) => (p.message ?? "").trim() === want && (metaTime(p.created_time) ?? Infinity) >= since * 1000);
      return hit ? { id: hit.id, url: hit.permalink_url ?? `https://www.facebook.com/${hit.id}` } : null;
    },

    async findInstagramPost(args) {
      if (!args.pageToken) throw new MetaError("invalid_request", "page token is missing");
      if (!ID.test(args.igAccountId)) throw new MetaError("invalid_request", "igAccountId must be numeric");
      const since = args.since.getTime() - SINCE_SLACK_MS;
      const body = await call(`${META_GRAPH_BASE}/${args.igAccountId}/media?fields=id,caption,timestamp,permalink&limit=25`, MediaPage, args.pageToken);
      const want = args.caption.trim();
      const hit = body.data.find((m) => (m.caption ?? "").trim() === want && (metaTime(m.timestamp) ?? -Infinity) >= since);
      return hit ? { id: hit.id, url: hit.permalink ?? null } : null;
    },
  };
}
