import { describe, expect, it } from "vitest";
import { httpGbpProvider } from "./http";

const ref = { accountId: "1", locationId: "2" };
const provider = (fetchImpl: typeof fetch) => httpGbpProvider({ accessToken: async () => "t", fetchImpl, readTimeoutMs: 20 });

describe("Business Profile reads (#64)", () => {
  it("gives up on a read Google never answers", async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    await expect(provider(hang).listReviews(ref)).rejects.toMatchObject({ kind: "unavailable" });
  }, 2_000);

  it("does not read an unreadable 200 as an empty review page", async () => {
    const page: typeof fetch = async () => new Response("<html>busy</html>", { status: 200 });
    await expect(provider(page).listReviews(ref)).rejects.toMatchObject({ kind: "bad_response" });
  });

  it("puts no deadline on a write", async () => {
    let signal: AbortSignal | null | undefined = null;
    const ok: typeof fetch = async (_url, init) => {
      signal = init?.signal;
      return new Response("", { status: 200 });
    };
    await provider(ok).updateInfo({ ref, patch: { phone: "313-555-0100" }, consentGrantId: "00000000-0000-0000-0000-000000000000" });
    expect(signal).toBeUndefined();
  });
});

describe("the last check, with the token in hand", () => {
  it.each(["getReview", "replyToReview"] as const)("%s is not sent when the check says no after the token arrives", async (call) => {
    let allowed = true;
    let sent = 0;
    const gbp = httpGbpProvider({
      // Turned off while the token is being fetched.
      accessToken: async () => ((allowed = false), "t"),
      fetchImpl: async () => (sent++, new Response("{}", { status: 200 })),
    });
    const beforeSend = async () => allowed;
    const asked =
      call === "getReview"
        ? gbp.getReview(ref, "r1", { beforeSend })
        : gbp.replyToReview({ ref, reviewId: "r1", body: "Thanks.", consentGrantId: "00000000-0000-0000-0000-000000000000" }, { beforeSend });
    await expect(asked).rejects.toMatchObject({ kind: "unavailable" });
    expect(sent).toBe(0);
  });
});
