/**
 * A mocked Google for the adapter tests (issue #64). Test support only: no
 * application file imports it. Every response is built in code here, so no
 * Business Profile Content is ever committed as a fixture (INV-21, INV-22).
 */

export interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string | undefined;
}

export type Route = (call: RecordedCall) => { status: number; body?: unknown } | undefined;

export function mockFetch(routes: Route[]): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(call);
    for (const route of routes) {
      const hit = route(call);
      if (hit) return new Response(hit.body === undefined ? null : JSON.stringify(hit.body), { status: hit.status, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export const REF = { accountId: "1234567890", locationId: "9876543210" } as const;
export const GRANT = "6f1c2a4e-1d2b-4c3d-9e8f-0a1b2c3d4e5f";

export function locationBody(over: Record<string, unknown> = {}) {
  return {
    name: `locations/${REF.locationId}`,
    title: "Woodward Plumbing",
    phoneNumbers: { primaryPhone: "(313) 555-0142" },
    websiteUri: "https://woodwardplumbing.test/",
    regularHours: {
      periods: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"].map((d) => ({
        openDay: d,
        openTime: { hours: 8 },
        closeDay: d,
        closeTime: { hours: 17 },
      })),
    },
    metadata: { mapsUri: "https://maps.google.com/maps?cid=1111111111111111111", newReviewUri: "https://g.page/r/CabcDEF123456/review" },
    ...over,
  };
}

export function reviewsBody() {
  return {
    reviews: [
      {
        reviewId: "AbFvOqm1",
        reviewer: { displayName: "Dana K." },
        starRating: "FIVE",
        comment: "Fixed our water heater the same day.",
        createTime: "2026-11-01T15:00:00Z",
        reviewReply: { comment: "Thanks, Dana." },
      },
      { reviewId: "AbFvOqm2", reviewer: { isAnonymous: true }, starRating: "TWO", comment: "Late by an hour.", createTime: "2026-10-20T15:00:00Z" },
      { reviewId: "AbFvOqm3", reviewer: { displayName: "Lee" }, starRating: "FOUR", createTime: "2026-10-10T15:00:00Z" },
    ],
    averageRating: 3.7,
    totalReviewCount: 3,
  };
}
