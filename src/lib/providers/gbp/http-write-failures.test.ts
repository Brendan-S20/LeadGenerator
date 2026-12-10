import { describe, expect, it } from "vitest";
import { httpGbpProvider } from "./http";
import { isGbpError, type GbpErrorKind } from "./errors";
import { GRANT, REF, mockFetch } from "./mock-google";

/**
 * Issue #64: the failure paths of the three writes (profile patch, local
 * post, review reply), over a mocked fetch only. No Google call is made and
 * no real profile is written. Each failed write is exactly one request (never
 * retried, so a 5xx cannot double-post), maps to a typed error, and the error
 * quotes neither the token, the response body, the text written nor the URL.
 */
const TOKEN = "ya29.write-failure-token";
const SECRET_TEXT = "Open Saturday 9 to 5, call 313-555-0100";
const fails = (kind: GbpErrorKind) => (e: unknown) => isGbpError(e) && e.kind === kind;

const writes = {
  updateInfo: (gbp: ReturnType<typeof httpGbpProvider>) => gbp.updateInfo({ ref: REF, patch: { phone: "313-555-0100" }, consentGrantId: GRANT }),
  createPost: (gbp: ReturnType<typeof httpGbpProvider>) => gbp.createPost({ ref: REF, body: SECRET_TEXT, consentGrantId: GRANT }),
  replyToReview: (gbp: ReturnType<typeof httpGbpProvider>) => gbp.replyToReview({ ref: REF, reviewId: "AbFvOqm1", body: SECRET_TEXT, consentGrantId: GRANT }),
} as const;

const STATUSES = [
  [400, "invalid_request"],
  [401, "unauthorized"],
  [403, "unauthorized"],
  [404, "not_found"],
  [429, "rate_limited"],
  [500, "unavailable"],
  [503, "unavailable"],
] as const;

describe("GBP writes fail closed (mocked Google)", () => {
  for (const [name, run] of Object.entries(writes)) {
    describe(name, () => {
      it.each(STATUSES)("HTTP %i is %s: one request, no retry, nothing quoted", async (status, kind) => {
        const mock = mockFetch([() => ({ status, body: { error: { message: `${TOKEN} ${SECRET_TEXT}` } } })]);
        const gbp = httpGbpProvider({ accessToken: async () => TOKEN, fetchImpl: mock.fetchImpl });
        const err = await run(gbp).catch((e: unknown) => e);
        expect(fails(kind)(err)).toBe(true);
        expect(mock.calls).toHaveLength(1);
        const text = `${(err as Error).message} ${JSON.stringify(err)}`;
        expect(text).not.toMatch(/ya29|Saturday|313-555|googleapis|updateMask|AbFvOqm1/);
      });

      it("a network failure is unavailable, after one request", async () => {
        let n = 0;
        const fetchImpl = (async () => {
          n++;
          throw new Error(`connect failed ${TOKEN}`);
        }) as unknown as typeof fetch;
        const err = await run(httpGbpProvider({ accessToken: async () => TOKEN, fetchImpl })).catch((e: unknown) => e);
        expect(fails("unavailable")(err)).toBe(true);
        expect(n).toBe(1);
        expect(String((err as Error).message)).not.toContain("ya29");
      });

      it("a 2xx the schema refuses is bad_response only where a body is read, and a write that returns nothing still succeeds", async () => {
        const mock = mockFetch([() => ({ status: 200, body: name === "createPost" ? { unexpected: true } : {} })]);
        const gbp = httpGbpProvider({ accessToken: async () => TOKEN, fetchImpl: mock.fetchImpl });
        if (name === "createPost") await expect(run(gbp)).rejects.toSatisfy(fails("bad_response"));
        else await expect(run(gbp)).resolves.toBeUndefined();
        expect(mock.calls).toHaveLength(1);
      });
    });
  }

  it("no write is sent when the token cannot be obtained", async () => {
    const mock = mockFetch([() => ({ status: 200, body: {} })]);
    const gbp = httpGbpProvider({
      accessToken: async () => {
        throw new Error("token refresh failed");
      },
      fetchImpl: mock.fetchImpl,
    });
    for (const run of Object.values(writes)) await expect(run(gbp)).rejects.toThrow();
    expect(mock.calls).toHaveLength(0);
  });
});
