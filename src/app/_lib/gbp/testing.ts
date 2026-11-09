/**
 * Test support for the Business Profile app layer (issue #64). No application
 * file imports it. Every location and review is built in code, never read
 * from a committed fixture (INV-21, INV-22).
 */
import { randomBytes } from "node:crypto";
import { fakeGbpProvider, type GbpOAuthConfig } from "@/lib/providers/gbp";
import { GBP_SCOPE } from "@/lib/providers/gbp/oauth";
import type { GbpLocation, GbpReviewPage } from "@/lib/providers/types";

export const REF = { accountId: "1234567890", locationId: "9876543210" } as const;
export const SLUG = "woodward-plumbing";
export const OAUTH: GbpOAuthConfig = { clientId: "client.apps.googleusercontent.test", clientSecret: "test-only", redirectUri: "https://customerready.test/api/gbp/callback" };
export const tokenKey = () => randomBytes(32);

export const LOCATION: GbpLocation = {
  ref: REF,
  title: "Woodward Plumbing",
  primaryPhone: "(313) 555-0142",
  hours: { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00" },
  newReviewUri: "https://g.page/r/CabcDEF123456/review",
  mapsUri: "https://maps.google.com/maps?cid=1111111111111111111",
};

export function reviewPage(): GbpReviewPage {
  return {
    averageRating: 4.5,
    totalReviewCount: 4,
    reviews: [
      { id: "r1", author: "Dana K.", rating: 5, comment: "Fixed our water heater the same day.", createdAt: new Date("2026-11-01T15:00:00Z"), ownerReply: "Thanks, Dana." },
      { id: "r2", author: "A Google user", rating: 2, comment: "Late by an hour, but the work was fine.", createdAt: new Date("2026-10-20T15:00:00Z") },
      { id: "r3", author: "Lee", rating: 4, comment: "", createdAt: new Date("2026-10-10T15:00:00Z") },
      { id: "r4", author: "Sam O.", rating: 5, comment: "x".repeat(901), createdAt: new Date("2026-10-05T15:00:00Z") },
    ],
  };
}

export function fakeGbp() {
  return fakeGbpProvider({ locations: [LOCATION], reviews: { [`${REF.accountId}/${REF.locationId}`]: reviewPage() } });
}

/**
 * A mocked Google: the token endpoint, the revoke endpoint, a location read
 * that answers only for the locations this token can reach (default: the test
 * location), and each account's location list (default: the test account holds
 * every reachable location). Any other account answers 403, as the Business
 * Information API does for an account the caller cannot see. `revoked` records
 * each token sent to the revoke endpoint.
 */
export function googleAuth(
  opts: { revokeStatus?: number; reachable?: readonly string[]; accounts?: Readonly<Record<string, readonly string[]>> } = {},
) {
  const calls: string[] = [];
  const revoked: string[] = [];
  const reachable = opts.reachable ?? [REF.locationId];
  const accounts = opts.accounts ?? { [REF.accountId]: reachable };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/revoke")) {
      revoked.push(new URLSearchParams(String(init?.body ?? "")).get("token") ?? "");
      return new Response(null, { status: opts.revokeStatus ?? 200 });
    }
    const list = /\/v1\/accounts\/(\d+)\/locations\?/.exec(url);
    if (list) {
      const held = accounts[list[1]!];
      return held
        ? new Response(JSON.stringify({ locations: held.map((id) => ({ name: `locations/${id}` })) }), { status: 200 })
        : new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 });
    }
    const loc = /\/v1\/locations\/(\d+)\?/.exec(url);
    if (loc) {
      return reachable.includes(loc[1]!)
        ? new Response(JSON.stringify({ name: `locations/${loc[1]}`, title: "Woodward Plumbing" }), { status: 200 })
        : new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    const form = new URLSearchParams(String(init?.body ?? ""));
    const refresh = form.get("grant_type") === "authorization_code" ? { refresh_token: "1//test-refresh" } : {};
    return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3599, scope: GBP_SCOPE, token_type: "Bearer", ...refresh }), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls, revoked };
}
