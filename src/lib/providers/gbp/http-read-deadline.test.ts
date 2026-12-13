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
