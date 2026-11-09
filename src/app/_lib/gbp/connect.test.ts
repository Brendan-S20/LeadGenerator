import { describe, expect, it } from "vitest";
import { decryptToken } from "@/lib/providers/gbp";
import { accessTokenFor, disconnect, finishConnect, type ConnectRefusalLog } from "./connect";
import { GBP_CONSENT_WORDING } from "./consent";
import { GBP_ENABLED } from "./flag";
import { memoryGbpStore } from "./store";
import { syncProfile, syncReviews } from "./sync";
import { OAUTH, REF, SLUG, fakeGbp, googleAuth, tokenKey } from "./testing";

const BOTH = ["profile_info", "site_reviews"] as const;
const connectArgs = { tenantSlug: SLUG, grantedBy: "acct_owner", code: "4/code", ref: REF, classes: BOTH, allowDraftCopy: true };

describe("Business Profile connect and disconnect (issue #64)", () => {
  it("the flag is false, and while it is a connect refuses before calling Google", async () => {
    expect(GBP_ENABLED).toBe(false);
    const auth = googleAuth();
    const store = memoryGbpStore();
    expect(await finishConnect(connectArgs, { store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: auth.fetchImpl })).toEqual({ ok: false, reason: "disabled" });
    expect(auth.calls).toHaveLength(0);
  });

  it("refuses a real connect while the consent wording is a draft", async () => {
    const store = memoryGbpStore();
    const result = await finishConnect({ ...connectArgs, allowDraftCopy: false }, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(result).toEqual({ ok: false, reason: "copy_not_approved" });
  });

  it("records a grant per ticked class with the exact words, and stores the refresh token encrypted", async () => {
    const store = memoryGbpStore();
    const key = tokenKey();
    const result = await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: key, fetchImpl: googleAuth().fetchImpl });
    if (!result.ok) throw new Error(result.reason);
    expect(result.grantIds).toHaveLength(2);
    expect((await store.activeGrant(SLUG, "profile_info"))?.evidence).toBe(GBP_CONSENT_WORDING.profile_info);
    expect((await store.activeGrant(SLUG, "site_reviews"))?.method).toBe("portal_toggle");
    expect(result.connection.refreshTokenEnc.toString("utf8")).not.toContain("test-refresh");
    expect(decryptToken(result.connection.refreshTokenEnc, key)).toBe("1//test-refresh");
    expect(await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: key, fetchImpl: googleAuth().fetchImpl })).toEqual({ ok: false, reason: "already_connected" });
  });

  it("grants only the classes the owner ticked, and nothing for none (compliance finding 3)", async () => {
    const only = memoryGbpStore();
    const a = await finishConnect({ ...connectArgs, classes: ["site_reviews"] }, { enabled: true, store: only, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(a.ok && a.grantIds).toHaveLength(1);
    expect(await only.activeGrant(SLUG, "profile_info")).toBeNull();
    const none = memoryGbpStore();
    const b = await finishConnect({ ...connectArgs, classes: [] }, { enabled: true, store: none, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(b.ok && b.grantIds).toEqual([]);
    for (const cls of ["profile_info", "site_reviews", "reviews"] as const) expect(await none.activeGrant(SLUG, cls)).toBeNull();
  });

  it("showing reviews on the site never authorizes a reply on Google (compliance finding 2)", async () => {
    const store = memoryGbpStore();
    await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(await store.activeGrant(SLUG, "reviews")).toBeNull();
    expect(GBP_CONSENT_WORDING.site_reviews).toContain("will not reply to any review for me");
  });

  it("disconnect revokes the token at Google, stops every write, and drops cached Content at once", async () => {
    const store = memoryGbpStore();
    const key = tokenKey();
    const auth = googleAuth();
    const connected = await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: key, fetchImpl: auth.fetchImpl });
    if (!connected.ok) throw new Error(connected.reason);
    const gbp = fakeGbp();
    await syncReviews(connected.connection, { enabled: true, store, gbp });
    expect((await store.reviews(connected.connection.id)).length).toBeGreaterThan(0);

    expect(await disconnect(SLUG, { store, tokenKey: key, fetchImpl: auth.fetchImpl })).toEqual({ ok: true, revoked: 1, googleAnswered: true });
    expect(auth.calls.at(-1)).toBe("https://oauth2.googleapis.com/revoke");
    expect(await store.activeGrant(SLUG, "profile_info")).toBeNull();
    expect(await store.reviews(connected.connection.id)).toEqual([]);

    const [revoked] = await store.connections(SLUG);
    expect(revoked).toMatchObject({ snapshotFetchedAt: null, newReviewUri: null, mapsUri: null, averageRating: null });
    const sync = await syncProfile(
      { connection: revoked!, facts: { phone: "313-555-0199", hours: {}, serviceArea: [], services: [] }, confirmed: new Set(["phone"]) },
      { enabled: true, store, gbp },
    );
    expect(sync).toEqual({ status: "refused", reason: "revoked" });
    expect(gbp.writes).toHaveLength(0);
    await expect(accessTokenFor(revoked!, { oauth: OAUTH, tokenKey: key, fetchImpl: auth.fetchImpl })).rejects.toThrow(/revoked/);
  });

  it("revokes on our side even when Google's revoke endpoint is down, and says so", async () => {
    const store = memoryGbpStore();
    const key = tokenKey();
    await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: key, fetchImpl: googleAuth().fetchImpl });
    const result = await disconnect(SLUG, { store, tokenKey: key, fetchImpl: googleAuth({ revokeStatus: 503 }).fetchImpl });
    expect(result).toEqual({ ok: true, revoked: 1, googleAnswered: false });
    expect((await store.connections(SLUG))[0]!.revokedAt).not.toBeNull();
  });

  it("refuses a location another tenant holds live, before any call to Google (keeper item 1)", async () => {
    const store = memoryGbpStore();
    const first = await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(first.ok).toBe(true);
    const auth = googleAuth();
    const other = await finishConnect({ ...connectArgs, tenantSlug: "bravo-heating" }, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: auth.fetchImpl });
    expect(other).toEqual({ ok: false, reason: "location_taken" });
    expect(auth.calls).toHaveLength(0);
    await disconnect(SLUG, { store, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    const after = await finishConnect({ ...connectArgs, tenantSlug: "bravo-heating" }, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: googleAuth().fetchImpl });
    expect(after.ok).toBe(true);
  });

  it("refuses a location the issued token cannot reach, and stores nothing (keeper item 5)", async () => {
    const store = memoryGbpStore();
    const auth = googleAuth({ reachable: ["1111111111"] });
    const result = await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: auth.fetchImpl });
    expect(result).toEqual({ ok: false, reason: "location_not_accessible" });
    // The read used the token just issued, against the location the caller named.
    expect(auth.calls.some((u) => u.includes(`/v1/locations/${REF.locationId}?`))).toBe(true);
    expect(await store.connections(SLUG)).toEqual([]);
    for (const cls of ["profile_info", "site_reviews"] as const) expect(await store.activeGrant(SLUG, cls)).toBeNull();
  });

  describe("keeper follow-ups: the account check, and revoking the issued token on refusal", () => {
    const run = async (auth: ReturnType<typeof googleAuth>, store = memoryGbpStore()) => {
      const logs: ConnectRefusalLog[] = [];
      const result = await finishConnect(connectArgs, { enabled: true, store, oauth: OAUTH, tokenKey: tokenKey(), fetchImpl: auth.fetchImpl, log: (e) => logs.push(e) });
      return { result, logs, store };
    };
    const nothingStored = async (store: ReturnType<typeof memoryGbpStore>) => {
      expect(await store.connections(SLUG)).toEqual([]);
      for (const cls of ["profile_info", "site_reviews"] as const) expect(await store.activeGrant(SLUG, cls)).toBeNull();
    };

    it("checks the account against the issued token on a good connect", async () => {
      const auth = googleAuth();
      const { result, logs } = await run(auth);
      expect(result.ok).toBe(true);
      expect(auth.calls.some((u) => u.includes(`/v1/accounts/${REF.accountId}/locations?`))).toBe(true);
      expect(auth.revoked).toEqual([]);
      expect(logs).toEqual([]);
    });

    it("refuses account_mismatch when the location is readable but not filed under the named account", async () => {
      const auth = googleAuth({ accounts: { [REF.accountId]: ["5555555555"] } });
      const { result, logs, store } = await run(auth);
      expect(result).toEqual({ ok: false, reason: "account_mismatch" });
      expect(auth.revoked).toEqual(["1//test-refresh"]);
      expect(logs).toEqual([{ event: "gbp.connect.refused", tenantSlug: SLUG, accountId: REF.accountId, locationId: REF.locationId, reason: "account_mismatch", revoked: true }]);
      await nothingStored(store);
    });

    it("refuses account_not_accessible when the token cannot see the named account", async () => {
      const auth = googleAuth({ accounts: { "4444444444": [REF.locationId] } });
      const { result, logs, store } = await run(auth);
      expect(result).toEqual({ ok: false, reason: "account_not_accessible" });
      expect(auth.revoked).toEqual(["1//test-refresh"]);
      expect(logs[0]).toMatchObject({ reason: "account_not_accessible", revoked: true });
      await nothingStored(store);
    });

    it("revokes the issued token when the location is not reachable, and logs identifiers only", async () => {
      const auth = googleAuth({ reachable: ["1111111111"] });
      const { result, logs } = await run(auth);
      expect(result).toEqual({ ok: false, reason: "location_not_accessible" });
      expect(auth.revoked).toEqual(["1//test-refresh"]);
      const line = JSON.stringify(logs);
      expect(line).not.toMatch(/1\/\/test-refresh|ya29|4\/code/);
    });

    it("keeps the refusal when Google's revoke fails, and says so in the log", async () => {
      const auth = googleAuth({ revokeStatus: 503, accounts: { [REF.accountId]: [] } });
      const { result, logs } = await run(auth);
      expect(result).toEqual({ ok: false, reason: "account_mismatch" });
      expect(logs[0]).toMatchObject({ reason: "account_mismatch", revoked: false });
    });

    it("a throwing logger never turns a refusal into a crash", async () => {
      const auth = googleAuth({ accounts: { [REF.accountId]: [] } });
      const result = await finishConnect(connectArgs, {
        enabled: true,
        store: memoryGbpStore(),
        oauth: OAUTH,
        tokenKey: tokenKey(),
        fetchImpl: auth.fetchImpl,
        log: () => {
          throw new Error("log sink down");
        },
      });
      expect(result).toEqual({ ok: false, reason: "account_mismatch" });
      expect(auth.revoked).toEqual(["1//test-refresh"]);
    });

    it("refusals before Google issues a token revoke nothing (there is nothing to revoke)", async () => {
      const store = memoryGbpStore();
      await run(googleAuth(), store);
      const auth = googleAuth();
      const { result } = await run(auth, store);
      expect(result).toEqual({ ok: false, reason: "already_connected" });
      expect(auth.calls).toEqual([]);
      expect(auth.revoked).toEqual([]);
    });
  });
});
