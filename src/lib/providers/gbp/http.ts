import { z } from "zod";
import { GBP_POST_ACTION_TYPES, GBP_POST_TOPICS, type GbpLocation, type GbpLocationRef, type GbpPostInput, type GbpPostMoment, type GbpProfilePatch, type GbpProvider, type GbpReadOptions, type GbpReplyTarget, type GbpReview, type GbpReviewPage } from "../types";
import { GbpError, kindForStatus } from "./errors";
import { hoursToPeriods, normalizeHours, periodsSignature, periodsToHours } from "./hours";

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
 * which is false. Google granted API access to the Cloud project on Oct 29,
 * 2026 (case 2-7449000041654; the earlier case 5-3458000042388 was rejected,
 * see ADR-0045).
 */

export const BUSINESS_INFO_BASE = "https://mybusinessbusinessinformation.googleapis.com/v1";
export const LEGACY_BASE = "https://mybusiness.googleapis.com/v4";

/** The fields we read. Narrow on purpose: nothing else is fetched, so nothing else can be cached by accident. */
export const LOCATION_READ_MASK = "name,title,phoneNumbers,websiteUri,regularHours,metadata";

/** The most reviews one sync reads, newest first. Selection is by date only, never by rating (FTC 16 CFR 465). */
export const REVIEW_PAGE_SIZE = 50;

/** How long one read may take, body included, before it counts as unavailable. Writes carry no deadline. */
export const READ_TIMEOUT_MS = 15_000;

export interface HttpGbpOptions {
  readonly accessToken: () => Promise<string>;
  readonly fetchImpl?: typeof fetch;
  /** Tests only. Falls back to `READ_TIMEOUT_MS`. */
  readonly readTimeoutMs?: number;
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
    reviewReply: z.object({ comment: z.string(), updateTime: z.string().optional() }).passthrough().optional(),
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
/** One review in our shape. Null for a star rating Google leaves unspecified. */
function reviewOf(r: z.infer<typeof ReviewBody>): GbpReview | null {
  const rating = STAR[r.starRating];
  if (!rating) return null;
  const createdAt = new Date(r.createTime);
  if (Number.isNaN(createdAt.getTime())) throw new GbpError("bad_response", "a review carried an unreadable createTime");
  const name = r.reviewer.displayName?.trim();
  return {
    id: r.reviewId,
    author: r.reviewer.isAnonymous || !name ? ANONYMOUS_REVIEWER : name,
    rating,
    comment: (r.comment ?? "").trim(),
    createdAt,
    ...(r.reviewReply?.comment ? { ownerReply: r.reviewReply.comment.trim() } : {}),
    ...(r.reviewReply?.updateTime && !Number.isNaN(Date.parse(r.reviewReply.updateTime)) ? { ownerReplyAt: new Date(r.reviewReply.updateTime) } : {}),
  };
}

function checkReviewId(reviewId: string): void {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(reviewId)) throw new GbpError("invalid_request", "reviewId is not a Google review id");
}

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
  return async function call<S extends z.ZodTypeAny>(url: string, schema: S, init: { method?: string; body?: unknown; beforeSend?: GbpReadOptions["beforeSend"] } = {}): Promise<z.output<S>> {
    const token = await options.accessToken();
    if (init.beforeSend && !(await init.beforeSend())) throw new GbpError("unavailable", "the request was dropped before it was sent");
    const method = init.method ?? "GET";
    // Reads only: a write cut off part way may still have landed at Google.
    const signal = method === "GET" ? AbortSignal.timeout(options.readTimeoutMs ?? READ_TIMEOUT_MS) : undefined;
    let response: Response;
    try {
      response = await doFetch(url, {
        method,
        ...(signal ? { signal } : {}),
        headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      throw new GbpError("unavailable", "the Business Profile API did not answer");
    }
    if (!response.ok) throw new GbpError(kindForStatus(response.status), `the Business Profile API answered ${response.status}`, response.status);
    // A read whose body never arrives or is not JSON is a failure, not an empty answer:
    // every review field has a default, so `{}` would replace the cache with nothing.
    const raw = await response.json().catch(() => {
      if (method === "GET") throw new GbpError("bad_response", "the Business Profile API answer could not be read");
      return undefined;
    });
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
    async getLocation(ref, opts) {
      checkRef(ref);
      const body = await call(`${locationUrl(ref)}?readMask=${encodeURIComponent(LOCATION_READ_MASK)}`, LocationBody, { beforeSend: opts?.beforeSend });
      const hours = body.regularHours ? periodsToHours(body.regularHours.periods) : undefined;
      const location: GbpLocation = {
        ref,
        title: body.title,
        ...(body.phoneNumbers?.primaryPhone ? { primaryPhone: body.phoneNumbers.primaryPhone } : {}),
        ...(body.websiteUri ? { websiteUri: body.websiteUri } : {}),
        ...(hours ? { hours } : {}),
        ...(body.regularHours && !hours ? { unreadableHours: periodsSignature(body.regularHours.periods) } : {}),
        ...(body.metadata?.newReviewUri ? { newReviewUri: body.metadata.newReviewUri } : {}),
        ...(body.metadata?.mapsUri ? { mapsUri: body.metadata.mapsUri } : {}),
      };
      return location;
    },

    async listReviews(ref, opts): Promise<GbpReviewPage> {
      checkRef(ref);
      const body = await call(`${legacyUrl(ref)}/reviews?pageSize=${REVIEW_PAGE_SIZE}&orderBy=updateTime%20desc`, ReviewList, { beforeSend: opts?.beforeSend });
      const reviews: GbpReview[] = [];
      for (const r of body.reviews) {
        const review = reviewOf(r);
        if (review) reviews.push(review);
      }
      return {
        reviews,
        ...(body.averageRating !== undefined ? { averageRating: body.averageRating } : {}),
        ...(body.totalReviewCount !== undefined ? { totalReviewCount: body.totalReviewCount } : {}),
      };
    },

    async getReview(ref, reviewId, opts): Promise<GbpReview> {
      checkRef(ref);
      checkReviewId(reviewId);
      const review = reviewOf(await call(`${legacyUrl(ref)}/reviews/${reviewId}`, ReviewBody, { beforeSend: opts?.beforeSend }));
      if (!review || review.id !== reviewId) throw new GbpError("bad_response", "Google did not answer with the review that was asked for");
      return review;
    },

    async replyToReview(args, opts) {
      const { reviewId, body, consentGrantId } = args;
      checkConsent(consentGrantId);
      const ref = replyTargetRef(args);
      checkReviewId(reviewId);
      const comment = body.trim();
      if (comment.length < 1 || comment.length > 4096) throw new GbpError("invalid_request", "a reply is 1 to 4096 characters");
      await call(`${legacyUrl(ref)}/reviews/${reviewId}/reply`, z.unknown(), { method: "PUT", body: { comment }, beforeSend: opts?.beforeSend });
    },

    async createPost(input, opts) {
      checkConsent(input.consentGrantId);
      checkRef(input.ref);
      const post = await call(`${legacyUrl(input.ref)}/localPosts`, PostBody, { method: "POST", body: localPostBody(input), beforeSend: opts?.beforeSend });
      return { name: post.name };
    },

    async updateInfo({ ref, patch, consentGrantId }, opts) {
      checkConsent(consentGrantId);
      checkRef(ref);
      const { body, mask } = profilePatchBody(patch);
      await call(`${locationUrl(ref)}?updateMask=${encodeURIComponent(mask.join(","))}`, z.unknown(), { method: "PATCH", body, beforeSend: opts?.beforeSend });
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

    async listSuggestedEdits(ref, opts) {
      checkRef(ref);
      const body = await call(`${locationUrl(ref)}:getGoogleUpdated?readMask=${encodeURIComponent(LOCATION_READ_MASK)}`, GoogleUpdated, { beforeSend: opts?.beforeSend });
      return body.diffMask
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
        .map((field) => ({ field }));
    },
  };
}

/** Google's limits on a local post, from the v4 LocalPost reference. */
export const POST_LIMITS = { summary: 1500, eventTitle: 58, couponCode: 58, terms: 5000, url: 2048 } as const;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})$/;

function httpsUrl(value: string, what: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new GbpError("invalid_request", `${what} must be an absolute URL`);
  }
  if (url.protocol !== "https:") throw new GbpError("invalid_request", `${what} must be https`);
  if (url.toString().length > POST_LIMITS.url) throw new GbpError("invalid_request", `${what} is too long`);
  return url.toString();
}

function moment(m: GbpPostMoment, what: string): { date: { year: number; month: number; day: number }; time?: { hours: number; minutes: number } } {
  const d = DATE.exec(m.date);
  if (!d) throw new GbpError("invalid_request", `${what} date must be YYYY-MM-DD`);
  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) throw new GbpError("invalid_request", `${what} date is not a calendar date`);
  const out: ReturnType<typeof moment> = { date: { year, month, day } };
  if (m.time !== undefined) {
    const t = TIME.exec(m.time);
    const hours = t ? Number(t[1]) : -1;
    const minutes = t ? Number(t[2]) : -1;
    if (!t || hours > 23 || minutes > 59) throw new GbpError("invalid_request", `${what} time must be HH:MM`);
    out.time = { hours, minutes };
  }
  return out;
}

function momentKey(m: ReturnType<typeof moment>): number {
  return Date.UTC(m.date.year, m.date.month - 1, m.date.day, m.time?.hours ?? 0, m.time?.minutes ?? 0);
}

/**
 * A post input to Google's v4 `LocalPost` body. Exported for the tests and
 * the fake. Refuses before any request: a body outside 1 to 1500
 * characters, a photo or link that is not https, a `CALL` button with a url
 * or any other button without one, an event or offer block on a standard
 * post, an offer or event without its event block, an end before its start,
 * a title over 58 characters, a button on an offer (Google draws its own),
 * and a coupon or terms over Google's limits.
 */
export function localPostBody(input: GbpPostInput): Record<string, unknown> {
  const summary = input.body.trim();
  if (summary.length < 1 || summary.length > POST_LIMITS.summary) throw new GbpError("invalid_request", `a post is 1 to ${POST_LIMITS.summary} characters`);
  const topic = input.topic ?? "standard";
  if (!GBP_POST_TOPICS.includes(topic)) throw new GbpError("invalid_request", "topic must be standard, offer or event");
  const body: Record<string, unknown> = { languageCode: "en-US", summary, topicType: topic.toUpperCase() };

  if (input.photoUrl !== undefined) body.media = [{ mediaFormat: "PHOTO", sourceUrl: httpsUrl(input.photoUrl, "photoUrl") }];

  if (input.callToAction !== undefined) {
    if (topic === "offer") throw new GbpError("invalid_request", "an offer post takes no call-to-action button");
    const { actionType, url } = input.callToAction;
    if (!GBP_POST_ACTION_TYPES.includes(actionType)) throw new GbpError("invalid_request", "callToAction.actionType is not one Google offers");
    if (actionType === "CALL") {
      if (url !== undefined) throw new GbpError("invalid_request", "a CALL button uses the profile's phone and takes no url");
      body.callToAction = { actionType };
    } else {
      if (url === undefined) throw new GbpError("invalid_request", `a ${actionType} button needs a url`);
      body.callToAction = { actionType, url: httpsUrl(url, "callToAction.url") };
    }
  }

  if (topic === "standard") {
    if (input.event !== undefined || input.offer !== undefined) throw new GbpError("invalid_request", "a standard post carries no event or offer block");
    return body;
  }
  if (input.event === undefined) throw new GbpError("invalid_request", `an ${topic} post needs its event block`);
  const title = input.event.title.trim();
  if (title.length < 1 || title.length > POST_LIMITS.eventTitle) throw new GbpError("invalid_request", `an event title is 1 to ${POST_LIMITS.eventTitle} characters`);
  const start = moment(input.event.start, "event.start");
  const end = moment(input.event.end, "event.end");
  if (momentKey(end) < momentKey(start)) throw new GbpError("invalid_request", "event.end is before event.start");
  body.event = {
    title,
    schedule: {
      startDate: start.date,
      ...(start.time ? { startTime: start.time } : {}),
      endDate: end.date,
      ...(end.time ? { endTime: end.time } : {}),
    },
  };

  if (topic === "event") {
    if (input.offer !== undefined) throw new GbpError("invalid_request", "an event post carries no offer block");
    return body;
  }
  const offer: Record<string, string> = {};
  if (input.offer?.couponCode !== undefined) {
    const code = input.offer.couponCode.trim();
    if (code.length < 1 || code.length > POST_LIMITS.couponCode) throw new GbpError("invalid_request", `a coupon code is 1 to ${POST_LIMITS.couponCode} characters`);
    offer.couponCode = code;
  }
  if (input.offer?.redeemOnlineUrl !== undefined) offer.redeemOnlineUrl = httpsUrl(input.offer.redeemOnlineUrl, "offer.redeemOnlineUrl");
  if (input.offer?.termsConditions !== undefined) {
    const terms = input.offer.termsConditions.trim();
    if (terms.length < 1 || terms.length > POST_LIMITS.terms) throw new GbpError("invalid_request", `offer terms are 1 to ${POST_LIMITS.terms} characters`);
    offer.termsConditions = terms;
  }
  if (Object.keys(offer).length > 0) body.offer = offer;
  return body;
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
