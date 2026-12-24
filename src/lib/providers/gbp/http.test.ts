import { describe, expect, it } from "vitest";
import { ANONYMOUS_REVIEWER, httpGbpProvider, localPostBody, profilePatchBody } from "./http";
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

  it("fingerprints hours it cannot read, so two different split schedules differ whatever the order", async () => {
    const period = (open: number, close: number) => ({ openDay: "MONDAY", openTime: { hours: open }, closeDay: "MONDAY", closeTime: { hours: close } });
    const read = async (periods: unknown[]) => {
      const { gbp } = provider([() => ({ status: 200, body: locationBody({ regularHours: { periods } }) })]);
      return (await gbp.getLocation(REF)).unreadableHours;
    };
    const split = await read([period(8, 12), period(13, 17)]);
    expect(split).toBeTruthy();
    expect(await read([period(13, 17), period(8, 12)])).toBe(split);
    expect(await read([period(8, 12), period(14, 17)])).not.toBe(split);
    expect(await read([period(9, 17)])).toBeUndefined();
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

  it("reads one review from v4 in the same shape as the list", async () => {
    const one = (reviewsBody() as { reviews: unknown[] }).reviews[0];
    const { gbp, calls } = provider([(c) => (c.url.endsWith(`/v4/accounts/${REF.accountId}/locations/${REF.locationId}/reviews/AbFvOqm1`) ? { status: 200, body: one } : undefined)]);
    expect(await gbp.getReview(REF, "AbFvOqm1")).toMatchObject({ id: "AbFvOqm1", rating: 5, author: "Dana K.", ownerReply: "Thanks, Dana." });
    expect(calls).toHaveLength(1);
  });

  it("refuses a review answer for another id, a missing review and an id that is not Google's", async () => {
    const one = (reviewsBody() as { reviews: unknown[] }).reviews[0];
    const wrong = provider([() => ({ status: 200, body: one })]);
    await expect(wrong.gbp.getReview(REF, "AbFvOqm2")).rejects.toSatisfy(fails("bad_response"));
    const missing = provider([() => ({ status: 404, body: {} })]);
    await expect(missing.gbp.getReview(REF, "AbFvOqm1")).rejects.toSatisfy(fails("not_found"));
    const bad = provider([]);
    await expect(bad.gbp.getReview(REF, "../reply")).rejects.toSatisfy(fails("invalid_request"));
    expect(bad.calls).toHaveLength(0);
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

  describe("issue #179: a post with a photo, a button, and the offer and event kinds", () => {
    const ok = () => provider([(c) => (c.method === "POST" && c.url.endsWith("/localPosts") ? { status: 200, body: { name: "accounts/1/locations/2/localPosts/9" } } : undefined)]);
    const event = { title: "Fall furnace tune-up", start: { date: "2026-10-01", time: "08:00" }, end: { date: "2026-10-31", time: "17:30" } };

    it("standard: photo and a LEARN_MORE button, both https", async () => {
      const { gbp, calls } = ok();
      await gbp.createPost({ ref: REF, body: "New photos of the shop.", consentGrantId: GRANT, photoUrl: "https://woodwardplumbing.test/p/shop.jpg", callToAction: { actionType: "LEARN_MORE", url: "https://woodwardplumbing.test/about" } });
      expect(JSON.parse(calls[0]!.body!)).toEqual({
        languageCode: "en-US",
        summary: "New photos of the shop.",
        topicType: "STANDARD",
        media: [{ mediaFormat: "PHOTO", sourceUrl: "https://woodwardplumbing.test/p/shop.jpg" }],
        callToAction: { actionType: "LEARN_MORE", url: "https://woodwardplumbing.test/about" },
      });
    });

    it("a CALL button takes no url; every other button needs one; http is refused", () => {
      expect(localPostBody({ ref: REF, body: "Call us", consentGrantId: GRANT, callToAction: { actionType: "CALL" } }).callToAction).toEqual({ actionType: "CALL" });
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, callToAction: { actionType: "CALL", url: "https://a.test" } })).toThrow(/takes no url/);
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, callToAction: { actionType: "BOOK" } })).toThrow(/needs a url/);
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, callToAction: { actionType: "BOOK", url: "http://a.test" } })).toThrow(/https/);
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, photoUrl: "http://a.test/p.jpg" })).toThrow(/https/);
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, photoUrl: "not a url" })).toThrow(/absolute URL/);
    });

    it("event: the title and the schedule as Google's date and time parts", async () => {
      const { gbp, calls } = ok();
      await gbp.createPost({ ref: REF, body: "Tune-ups all month.", consentGrantId: GRANT, topic: "event", event });
      const body = JSON.parse(calls[0]!.body!);
      expect(body.topicType).toBe("EVENT");
      expect(body.event).toEqual({
        title: "Fall furnace tune-up",
        schedule: { startDate: { year: 2026, month: 10, day: 1 }, startTime: { hours: 8, minutes: 0 }, endDate: { year: 2026, month: 10, day: 31 }, endTime: { hours: 17, minutes: 30 } },
      });
      expect(body.offer).toBeUndefined();
    });

    it("offer: the event block plus coupon, link and terms; no button", async () => {
      const { gbp, calls } = ok();
      await gbp.createPost({
        ref: REF,
        body: "Ten percent off a tune-up.",
        consentGrantId: GRANT,
        topic: "offer",
        event: { title: "October offer", start: { date: "2026-10-01" }, end: { date: "2026-10-31" } },
        offer: { couponCode: "TUNEUP10", redeemOnlineUrl: "https://woodwardplumbing.test/book", termsConditions: "One per household." },
      });
      const body = JSON.parse(calls[0]!.body!);
      expect(body.topicType).toBe("OFFER");
      expect(body.event.schedule).toEqual({ startDate: { year: 2026, month: 10, day: 1 }, endDate: { year: 2026, month: 10, day: 31 } });
      expect(body.offer).toEqual({ couponCode: "TUNEUP10", redeemOnlineUrl: "https://woodwardplumbing.test/book", termsConditions: "One per household." });
      expect(() => localPostBody({ ref: REF, body: "x", consentGrantId: GRANT, topic: "offer", event, callToAction: { actionType: "CALL" } })).toThrow(/offer post takes no call-to-action/);
    });

    it("refuses the mismatched shapes before any request", async () => {
      const { gbp, calls } = ok();
      const bad: Array<[Record<string, unknown>, RegExp]> = [
        [{ topic: "event" }, /needs its event block/],
        [{ topic: "offer" }, /needs its event block/],
        [{ event }, /standard post carries no event/],
        [{ offer: { couponCode: "X" } }, /standard post carries no event or offer/],
        [{ topic: "event", event, offer: { couponCode: "X" } }, /event post carries no offer/],
        [{ topic: "event", event: { ...event, end: { date: "2026-09-30" } } }, /end is before/],
        [{ topic: "event", event: { ...event, start: { date: "2026-02-30" } } }, /calendar date/],
        [{ topic: "event", event: { ...event, start: { date: "2026-10-01", time: "25:00" } } }, /HH:MM/],
        [{ topic: "event", event: { ...event, title: "t".repeat(59) } }, /1 to 58/],
        [{ topic: "offer", event, offer: { couponCode: "c".repeat(59) } }, /1 to 58/],
        [{ topic: "offer", event, offer: { redeemOnlineUrl: "ftp://x.test" } }, /https/],
        [{ topic: "weekly" }, /standard, offer or event/],
        [{ body: "" }, /1 to 1500/],
      ];
      for (const [over, re] of bad) {
        await expect(gbp.createPost({ ref: REF, body: "x", consentGrantId: GRANT, ...over } as never)).rejects.toThrow(re);
      }
      expect(calls).toHaveLength(0);
    });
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
