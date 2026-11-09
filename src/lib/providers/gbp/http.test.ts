import { describe, expect, it } from "vitest";
import { ANONYMOUS_REVIEWER, httpGbpProvider, profilePatchBody } from "./http";
import { isGbpError, type GbpErrorKind } from "./errors";
import { GRANT, REF, locationBody, mockFetch, reviewsBody, type Route } from "./mock-google";

const token = async () => "ya29.test-access-token";

function provider(routes: Route[]) {
  const mock = mockFetch(routes);
  return { gbp: httpGbpProvider({ accessToken: token, fetchImpl: mock.fetchImpl }), calls: mock.calls };
}

const fails = (kind: GbpErrorKind) => (e: unknown) => isGbpError(e) && e.kind === kind;

describe("httpGbpProvider (issue #64), mocked Google", () => {
  it("reads a location with a narrow read mask and the bearer token", async () => {
    const { gbp, calls } = provider([(c) => (c.url.includes(`/v1/locations/${REF.locationId}?readMask=`) ? { status: 200, body: locationBody() } : undefined)]);
    const loc = await gbp.getLocation(REF);
    expect(loc.title).toBe("Woodward Plumbing");
    expect(loc.primaryPhone).toBe("(313) 555-0142");
    expect(loc.hours).toEqual({ mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00", sat: "closed", sun: "closed" });
    expect(loc.newReviewUri).toBe("https://g.page/r/CabcDEF123456/review");
    expect(calls[0]!.headers.authorization).toBe("Bearer ya29.test-access-token");
    expect(decodeURIComponent(calls[0]!.url)).toContain("readMask=name,title,phoneNumbers,websiteUri,regularHours,metadata");
  });

  it("leaves split hours unread rather than guessing", async () => {
    const split = { periods: [
      { openDay: "MONDAY", openTime: { hours: 8 }, closeDay: "MONDAY", closeTime: { hours: 12 } },
      { openDay: "MONDAY", openTime: { hours: 13 }, closeDay: "MONDAY", closeTime: { hours: 17 } },
    ] };
    const { gbp } = provider([() => ({ status: 200, body: locationBody({ regularHours: split }) })]);
    expect((await gbp.getLocation(REF)).hours).toBeUndefined();
  });

  it("lists reviews newest first from v4, keeps rating-only reviews, names anonymous reviewers as Google does", async () => {
    const { gbp, calls } = provider([(c) => (c.url.includes(`/v4/accounts/${REF.accountId}/locations/${REF.locationId}/reviews`) ? { status: 200, body: reviewsBody() } : undefined)]);
    const page = await gbp.listReviews(REF);
    expect(calls[0]!.url).toContain("orderBy=updateTime%20desc");
    expect(page.averageRating).toBe(3.7);
    expect(page.totalReviewCount).toBe(3);
    expect(page.reviews.map((r) => [r.id, r.rating, r.author])).toEqual([
      ["AbFvOqm1", 5, "Dana K."],
      ["AbFvOqm2", 2, ANONYMOUS_REVIEWER],
      ["AbFvOqm3", 4, "Lee"],
    ]);
    expect(page.reviews[0]!.ownerReply).toBe("Thanks, Dana.");
    expect(page.reviews[2]!.comment).toBe("");
  });

  it("refuses every write without a consent grant id, before any request (INV-1)", async () => {
    const { gbp, calls } = provider([() => ({ status: 200, body: {} })]);
    await expect(gbp.updateInfo({ ref: REF, patch: { phone: "313-555-0100" }, consentGrantId: "" })).rejects.toSatisfy(fails("no_consent"));
    await expect(gbp.createPost({ ref: REF, body: "Open Saturday", consentGrantId: "yes" })).rejects.toSatisfy(fails("no_consent"));
    await expect(gbp.replyToReview({ ref: REF, reviewId: "AbFvOqm1", body: "Thanks", consentGrantId: undefined as unknown as string })).rejects.toSatisfy(fails("no_consent"));
    expect(calls).toHaveLength(0);
  });

  it("patches only the masked fields, with hours as Google periods", async () => {
    const { gbp, calls } = provider([(c) => (c.method === "PATCH" ? { status: 200, body: {} } : undefined)]);
    await gbp.updateInfo({ ref: REF, patch: { phone: "(313) 555-0100", hours: { mon: "9:00-17:30", sat: "closed" } }, consentGrantId: GRANT });
    expect(decodeURIComponent(calls[0]!.url)).toContain("updateMask=phoneNumbers.primaryPhone,regularHours");
    const body = JSON.parse(calls[0]!.body!);
    expect(body.phoneNumbers).toEqual({ primaryPhone: "(313) 555-0100" });
    expect(body.regularHours.periods).toEqual([{ openDay: "MONDAY", openTime: { hours: 9, minutes: 0 }, closeDay: "MONDAY", closeTime: { hours: 17, minutes: 30 } }]);
    expect(body.websiteUri).toBeUndefined();
  });

  it("posts and replies on v4 with the consent grant checked", async () => {
    const { gbp, calls } = provider([
      (c) => (c.method === "POST" && c.url.endsWith("/localPosts") ? { status: 200, body: { name: "accounts/1/locations/2/localPosts/3" } } : undefined),
      (c) => (c.method === "PUT" && c.url.endsWith("/reviews/AbFvOqm1/reply") ? { status: 200, body: { comment: "Thanks" } } : undefined),
    ]);
    expect(await gbp.createPost({ ref: REF, body: " Open this Saturday. ", consentGrantId: GRANT })).toEqual({ name: "accounts/1/locations/2/localPosts/3" });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ languageCode: "en-US", summary: "Open this Saturday.", topicType: "STANDARD" });
    await gbp.replyToReview({ ref: REF, reviewId: "AbFvOqm1", body: "Thanks", consentGrantId: GRANT });
    expect(JSON.parse(calls[1]!.body!)).toEqual({ comment: "Thanks" });
  });

  it("accepts #143's { locationId } form only as the full v4 resource name", async () => {
    const { gbp, calls } = provider([(c) => (c.method === "PUT" ? { status: 200, body: {} } : undefined)]);
    await gbp.replyToReview({ locationId: `accounts/${REF.accountId}/locations/${REF.locationId}`, reviewId: "AbFvOqm1", body: "Thanks", consentGrantId: GRANT });
    expect(calls[0]!.url).toBe(`https://mybusiness.googleapis.com/v4/accounts/${REF.accountId}/locations/${REF.locationId}/reviews/AbFvOqm1/reply`);
    for (const locationId of ["loc-1", REF.locationId, `locations/${REF.locationId}`, "accounts/1/locations/2/../3"]) {
      await expect(gbp.replyToReview({ locationId, reviewId: "AbFvOqm1", body: "Thanks", consentGrantId: GRANT })).rejects.toSatisfy(fails("invalid_request"));
    }
    expect(calls).toHaveLength(1);
  });

  it.each([
    [401, "unauthorized"],
    [403, "unauthorized"],
    [404, "not_found"],
    [429, "rate_limited"],
    [503, "unavailable"],
  ] as const)("maps HTTP %i to %s and never quotes the token", async (status, kind) => {
    const { gbp } = provider([() => ({ status, body: { error: { message: "ya29.test-access-token leaked?" } } })]);
    const err = await gbp.getLocation(REF).catch((e: unknown) => e);
    expect(fails(kind)(err)).toBe(true);
    expect(String((err as Error).message)).not.toContain("ya29");
  });

  it("refuses a 2xx body with the wrong shape instead of returning part of it", async () => {
    const { gbp } = provider([() => ({ status: 200, body: { reviews: [{ reviewId: "x" }] } })]);
    await expect(gbp.listReviews(REF)).rejects.toSatisfy(fails("bad_response"));
  });

  it("refuses a non-numeric id before any request", async () => {
    const { gbp, calls } = provider([]);
    await expect(gbp.getLocation({ accountId: "1/../2", locationId: "3" })).rejects.toSatisfy(fails("invalid_request"));
    expect(calls).toHaveLength(0);
  });

  it("checks an account's own location list, paging until it finds the location or runs out", async () => {
    const pages: Record<string, unknown> = {
      first: { locations: [{ name: "locations/1" }], nextPageToken: "p2" },
      p2: { locations: [{ name: `locations/${REF.locationId}` }] },
    };
    const { gbp, calls } = provider([
      (c) => {
        if (!c.url.includes(`/v1/accounts/${REF.accountId}/locations?`)) return undefined;
        const token = new URL(c.url).searchParams.get("pageToken");
        return { status: 200, body: pages[token ?? "first"] };
      },
    ]);
    expect(await gbp.accountHoldsLocation(REF)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(new URL(calls[0]!.url).searchParams.get("readMask")).toBe("name");
    expect(await gbp.accountHoldsLocation({ ...REF, locationId: "777" })).toBe(false);
  });

  it("maps an account the token cannot see to unauthorized, and refuses a bad id before any request", async () => {
    const { gbp, calls } = provider([() => ({ status: 403, body: {} })]);
    await expect(gbp.accountHoldsLocation(REF)).rejects.toSatisfy(fails("unauthorized"));
    await expect(gbp.accountHoldsLocation({ accountId: "x", locationId: "1" })).rejects.toSatisfy(fails("invalid_request"));
    expect(calls).toHaveLength(1);
  });

  it("reads Google's suggested edits as field names for a person to review (INV-3)", async () => {
    const { gbp } = provider([(c) => (c.url.includes(":getGoogleUpdated") ? { status: 200, body: { location: {}, diffMask: "phoneNumbers,regularHours" } } : undefined)]);
    expect(await gbp.listSuggestedEdits(REF)).toEqual([{ field: "phoneNumbers" }, { field: "regularHours" }]);
  });
});

describe("profilePatchBody", () => {
  it("refuses an empty patch, an http website and overnight hours", () => {
    expect(() => profilePatchBody({})).toThrow(/empty patch/);
    expect(() => profilePatchBody({ websiteUri: "http://woodward.customerready.app/" })).toThrow(/https/);
    expect(() => profilePatchBody({ hours: { fri: "18:00-2:00" } })).toThrow(/same-day/);
    expect(() => profilePatchBody({ phone: "call us" })).toThrow(/phone/);
  });
});
