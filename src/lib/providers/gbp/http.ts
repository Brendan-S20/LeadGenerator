import { z } from "zod";
import type { GbpLocation, GbpLocationRef, GbpProfilePatch, GbpProvider, GbpReplyTarget, GbpReview, GbpReviewPage } from "../types";
import { GbpError, kindForStatus } from "./errors";
import { hoursToPeriods, normalizeHours, periodsToHours } from "./hours";

/**
 * The live Business Profile adapter (issue #64), over `fetch`.
 *
 * Location reads and profile writes use the Business Information API v1.
 * Reviews, replies and posts use the legacy v4.9 endpoints, which Google has
 * not replaced. Every response is parsed with zod; a 2xx body that does not
 * parse is a `bad_response`, never a partial result.
 *
 * Built for tests and for one connection at a time: `accessToken` is the
 * caller's (refresh and decrypt live with the connection, not here).
 *
 * Not called by anything that runs today. The callers sit behind `GBP_ENABLED`,
 * which is false, and the API itself answers only once Google grants access to
 * the Cloud project (case 5-3458000042388).
 */

export const BUSINESS_INFO_BASE = "https://mybusinessbusinessinformation.googleapis.com/v1";
export const LEGACY_BASE = "https://mybusiness.googleapis.com/v4";

/** The fields we read. Narrow on purpose: nothing else is fetched, so nothing else can be cached by accident. */
export const LOCATION_READ_MASK = "name,title,phoneNumbers,websiteUri,regularHours,metadata";

/** The most reviews one sync reads, newest first. Selection is by date only, never by rating (FTC 16 CFR 465). */
export const REVIEW_PAGE_SIZE = 50;

export interface HttpGbpOptions {
  readonly accessToken: () => Promise<string>;
  readonly fetchImpl?: typeof fetch;
}

const ID = /^\d{1,32}$/;

function checkRef(ref: GbpLocationRef): GbpLocationRef {
  if (!ID.test(ref.accountId) || !ID.test(ref.locationId)) throw new GbpError("invalid_request", "account and location ids must be numeric");
  return ref;
}

/** `{ ref }`, or `{ locationId }` as the v4 resource name `accounts/{a}/locations/{l}`. */
export function replyTargetRef(target: GbpReplyTarget): GbpLocationRef {
  if ("ref" in target) return checkRef(target.ref);
  const m = /^accounts\/(\d{1,32})\/locations\/(\d{1,32})$/.exec(target.locationId ?? "");
  if (!m) throw new GbpError("invalid_request", "locationId must be accounts/{account}/locations/{location}");
  return { accountId: m[1]!, locationId: m[2]! };
}

function checkConsent(consentGrantId: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(consentGrantId ?? "")) {
    throw new GbpError("no_consent", "a write needs the consent grant id it relies on (INV-1)");
  }
}

const Time = z.object({ hours: z.number().int().optional(), minutes: z.number().int().optional() }).passthrough();
const LocationBody = z
  .object({
    name: z.string(),
    title: z.string().default(""),
    phoneNumbers: z.object({ primaryPhone: z.string().optional() }).passthrough().optional(),
    websiteUri: z.string().optional(),
    regularHours: z
      .object({ periods: z.array(z.object({ openDay: z.string(), openTime: Time.optional(), closeDay: z.string(), closeTime: Time.optional() }).passthrough()).default([]) })
      .passthrough()
      .optional(),
    metadata: z.object({ mapsUri: z.string().optional(), newReviewUri: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

const STAR: Readonly<Record<string, 1 | 2 | 3 | 4 | 5>> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const ReviewBody = z
  .object({
    reviewId: z.string().min(1),
    reviewer: z.object({ displayName: z.string().optional(), isAnonymous: z.boolean().optional() }).passthrough().default({}),
    starRating: z.enum(["ONE", "TWO", "THREE", "FOUR", "FIVE", "STAR_RATING_UNSPECIFIED"]),
    comment: z.string().optional(),
    createTime: z.string(),
    reviewReply: z.object({ comment: z.string() }).passthrough().optional(),
  })
  .passthrough();
const ReviewList = z
  .object({
    reviews: z.array(ReviewBody).default([]),
    averageRating: z.number().min(0).max(5).optional(),
    totalReviewCount: z.number().int().min(0).optional(),
    nextPageToken: z.string().optional(),
  })
  .passthrough();
const PostBody = z.object({ name: z.string().min(1) }).passthrough();
const GoogleUpdated = z.object({ diffMask: z.string().default("") }).passthrough();
const LocationList = z
  .object({ locations: z.array(z.object({ name: z.string() }).passthrough()).default([]), nextPageToken: z.string().optional() })
  .passthrough();

/** Pages read when checking an account's locations: 100 each, so up to 1,000 locations. Past that, refuse rather than guess. */
export const ACCOUNT_LOCATION_PAGES = 10;

export const ANONYMOUS_REVIEWER = "A Google user";

/**
 * The one request helper every Business Profile adapter uses (Business
 * Information, the legacy v4.9 endpoints and Account Management), so there is
 * a single Google client: bearer token, JSON in and out, a typed error per
 * status, and a zod check on every 2xx body.
 */
export function gbpJsonCaller(options: HttpGbpOptions) {
  const doFetch = options.fetchImpl ?? fetch;
  return async function call<S extends z.ZodTypeAny>(url: string, schema: S, init: { method?: string; body?: unknown } = {}): Promise<z.output<S>> {
    const token = await options.accessToken();
    let response: Response;
    try {
      response = await doFetch(url, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      throw new GbpError("unavailable", "the Business Profile API did not answer");
    }
    if (!response.ok) throw new GbpError(kindForStatus(response.status), `the Business Profile API answered ${response.status}`, response.status);
    const raw = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) throw new GbpError("bad_response", "the Business Profile API answered with an unexpected shape");
    return parsed.data as z.output<S>;
  };
}

export function httpGbpProvider(options: HttpGbpOptions): GbpProvider {
  const call = gbpJsonCaller(options);

  const locationUrl = (ref: GbpLocationRef) => `${BUSINESS_INFO_BASE}/locations/${ref.locationId}`;
  const legacyUrl = (ref: GbpLocationRef) => `${LEGACY_BASE}/accounts/${ref.accountId}/locations/${ref.locationId}`;

  return {
    async getLocation(ref) {
      checkRef(ref);
      const body = await call(`${locationUrl(ref)}?readMask=${encodeURIComponent(LOCATION_READ_MASK)}`, LocationBody);
      const hours = body.regularHours ? periodsToHours(body.regularHours.periods) : undefined;
      const location: GbpLocation = {
        ref,
        title: body.title,
        ...(body.phoneNumbers?.primaryPhone ? { primaryPhone: body.phoneNumbers.primaryPhone } : {}),
        ...(body.websiteUri ? { websiteUri: body.websiteUri } : {}),
        ...(hours ? { hours } : {}),
        ...(body.metadata?.newReviewUri ? { newReviewUri: body.metadata.newReviewUri } : {}),
        ...(body.metadata?.mapsUri ? { mapsUri: body.metadata.mapsUri } : {}),
      };
      return location;
    },

    async listReviews(ref): Promise<GbpReviewPage> {
      checkRef(ref);
      const body = await call(`${legacyUrl(ref)}/reviews?pageSize=${REVIEW_PAGE_SIZE}&orderBy=updateTime%20desc`, ReviewList);
      const reviews: GbpReview[] = [];
      for (const r of body.reviews) {
        const rating = STAR[r.starRating];
        if (!rating) continue;
        const createdAt = new Date(r.createTime);
        if (Number.isNaN(createdAt.getTime())) throw new GbpError("bad_response", "a review carried an unreadable createTime");
        const name = r.reviewer.displayName?.trim();
        reviews.push({
          id: r.reviewId,
          author: r.reviewer.isAnonymous || !name ? ANONYMOUS_REVIEWER : name,
          rating,
          comment: (r.comment ?? "").trim(),
          createdAt,
          ...(r.reviewReply?.comment ? { ownerReply: r.reviewReply.comment.trim() } : {}),
        });
      }
      return {
        reviews,
        ...(body.averageRating !== undefined ? { averageRating: body.averageRating } : {}),
        ...(body.totalReviewCount !== undefined ? { totalReviewCount: body.totalReviewCount } : {}),
      };
    },

    async replyToReview(args) {
      const { reviewId, body, consentGrantId } = args;
      checkConsent(consentGrantId);
      const ref = replyTargetRef(args);
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(reviewId)) throw new GbpError("invalid_request", "reviewId is not a Google review id");
      const comment = body.trim();
      if (comment.length < 1 || comment.length > 4096) throw new GbpError("invalid_request", "a reply is 1 to 4096 characters");
      await call(`${legacyUrl(ref)}/reviews/${reviewId}/reply`, z.unknown(), { method: "PUT", body: { comment } });
    },

    async createPost({ ref, body, consentGrantId }) {
      checkConsent(consentGrantId);
      checkRef(ref);
      const summary = body.trim();
      if (summary.length < 1 || summary.length > 1500) throw new GbpError("invalid_request", "a post is 1 to 1500 characters");
      const post = await call(`${legacyUrl(ref)}/localPosts`, PostBody, {
        method: "POST",
        body: { languageCode: "en-US", summary, topicType: "STANDARD" },
      });
      return { name: post.name };
    },

    async updateInfo({ ref, patch, consentGrantId }) {
      checkConsent(consentGrantId);
      checkRef(ref);
      const { body, mask } = profilePatchBody(patch);
      await call(`${locationUrl(ref)}?updateMask=${encodeURIComponent(mask.join(","))}`, z.unknown(), { method: "PATCH", body });
    },

    async accountHoldsLocation(ref) {
      checkRef(ref);
      const want = `locations/${ref.locationId}`;
      let pageToken: string | undefined;
      for (let page = 0; page < ACCOUNT_LOCATION_PAGES; page++) {
        const url =
          `${BUSINESS_INFO_BASE}/accounts/${ref.accountId}/locations?readMask=name&pageSize=100` +
          (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
        const body = await call(url, LocationList);
        if (body.locations.some((l) => l.name === want)) return true;
        if (!body.nextPageToken) return false;
        pageToken = body.nextPageToken;
      }
      return false;
    },

    async listSuggestedEdits(ref) {
      checkRef(ref);
      const body = await call(`${locationUrl(ref)}:getGoogleUpdated?readMask=${encodeURIComponent(LOCATION_READ_MASK)}`, GoogleUpdated);
      return body.diffMask
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
        .map((field) => ({ field }));
    },
  };
}

/**
 * A patch to the v1 body and its update mask. Exported for the tests. Refuses
 * an empty patch, a website that is not https, and hours it cannot convert
 * exactly, so a write never sends a field half-understood.
 */
export function profilePatchBody(patch: GbpProfilePatch): { body: Record<string, unknown>; mask: string[] } {
  const body: Record<string, unknown> = {};
  const mask: string[] = [];
  if (patch.phone !== undefined) {
    const phone = patch.phone.trim();
    if (!/^[+()\d\s.-]{7,25}$/.test(phone) || phone.replace(/\D/g, "").length < 7) throw new GbpError("invalid_request", "phone is not a phone number");
    body.phoneNumbers = { primaryPhone: phone };
    mask.push("phoneNumbers.primaryPhone");
  }
  if (patch.websiteUri !== undefined) {
    let url: URL;
    try {
      url = new URL(patch.websiteUri);
    } catch {
      throw new GbpError("invalid_request", "websiteUri must be an absolute URL");
    }
    if (url.protocol !== "https:") throw new GbpError("invalid_request", "websiteUri must be https");
    body.websiteUri = url.toString();
    mask.push("websiteUri");
  }
  if (patch.hours !== undefined) {
    const hours = normalizeHours(patch.hours as Record<string, string>);
    if (!hours) throw new GbpError("invalid_request", "hours must be one same-day range or closed per day");
    body.regularHours = { periods: hoursToPeriods(hours) };
    mask.push("regularHours");
  }
  if (mask.length === 0) throw new GbpError("invalid_request", "an empty patch writes nothing");
  return { body, mask };
}
