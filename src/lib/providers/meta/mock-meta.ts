/**
 * A mocked Graph API for the adapter tests (issue #179). Test support only:
 * no application file imports it. Every response is built in code here, so
 * no real Meta data is committed as a fixture.
 */

export interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
}

export type Route = (call: RecordedCall) => { status: number; body?: unknown } | undefined;

export function mockFetch(routes: Route[]): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
    };
    calls.push(call);
    for (const route of routes) {
      const hit = route(call);
      if (hit) return new Response(hit.body === undefined ? null : JSON.stringify(hit.body), { status: hit.status, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: { message: "Unsupported get request.", code: 100 } }), { status: 400 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export const APP = { appId: "1681049443552293", appSecret: "test-app-secret", configId: null } as const;
export const REDIRECT = "https://customerready.app/account/social/callback";
export const USER_TOKEN = "EAAuserShortLivedToken";
export const LONG_TOKEN = "EAAuserLongLivedToken";
export const PAGE_TOKEN = "EAApageTokenForPage1";

export function pagesBody() {
  return {
    data: [
      { id: "100200300400500", name: "Woodward Plumbing", access_token: PAGE_TOKEN, instagram_business_account: { id: "17841400000000001", username: "woodwardplumbing" } },
      { id: "100200300400501", name: "Woodward Plumbing Northside", access_token: "EAApageTokenForPage2" },
    ],
    paging: { cursors: { before: "a", after: "b" } },
  };
}

export function permissionsBody(granted: readonly string[], declined: readonly string[] = []) {
  return { data: [...granted.map((p) => ({ permission: p, status: "granted" })), ...declined.map((p) => ({ permission: p, status: "declined" }))] };
}
