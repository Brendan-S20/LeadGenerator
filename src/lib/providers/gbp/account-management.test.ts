import { describe, expect, it } from "vitest";
import {
  ACCOUNT_MANAGEMENT_BASE,
  GBP_MANAGER_ACCOUNT_ENV,
  GBP_MANAGER_EMAIL_ENV,
  GBP_MANAGER_REFRESH_TOKEN_ENV,
  httpGbpManagerProvider,
  managerAccessToken,
  managerInviteEmail,
  readManagerAccount,
} from "./account-management";
import { fakeGbpManagerProvider } from "./fake-manager";
import { isGbpError, type GbpErrorKind } from "./errors";
import { mockFetch, type Route } from "./mock-google";

/**
 * The Account Management adapter (finding 4 on PR #147, the manager model).
 * Every call here is against a mocked Google built in code; nothing reaches
 * the network, and no Business Profile Content is committed as a fixture.
 */

const MANAGER = "7777777777";
const token = async () => "ya29.manager-access-token";
const fails = (kind: GbpErrorKind) => (e: unknown) => isGbpError(e) && e.kind === kind;

function provider(routes: Route[]) {
  const mock = mockFetch(routes);
  return { manager: httpGbpManagerProvider({ managerAccountId: MANAGER, accessToken: token, fetchImpl: mock.fetchImpl }), calls: mock.calls };
}

describe("httpGbpManagerProvider, mocked Google", () => {
  it("lists our pending location invitations with the manager's own bearer token, and drops the address", async () => {
    const { manager, calls } = provider([
      (c) =>
        c.url.startsWith(`${ACCOUNT_MANAGEMENT_BASE}/accounts/${MANAGER}/invitations`)
          ? {
              status: 200,
              body: {
                invitations: [
                  { name: `accounts/${MANAGER}/invitations/inv1`, role: "MANAGER", targetType: "LOCATIONS_ONLY", targetLocation: { locationName: "Woodward Plumbing", address: "1 Main St" } },
                  { name: `accounts/${MANAGER}/invitations/inv2`, role: "OWNER", targetType: "LOCATIONS_ONLY", targetLocation: { locationName: "Bravo Heating" } },
                  { name: `accounts/${MANAGER}/invitations/inv3`, role: "MANAGER", targetType: "ACCOUNTS_ONLY", targetAccount: { name: "accounts/1" } },
                ],
              },
            }
          : undefined,
    ]);
    const list = await manager.listPendingInvitations();
    expect(list).toEqual([
      { name: `accounts/${MANAGER}/invitations/inv1`, role: "MANAGER", target: "location", locationTitle: "Woodward Plumbing" },
      { name: `accounts/${MANAGER}/invitations/inv2`, role: "OWNER", target: "location", locationTitle: "Bravo Heating" },
      { name: `accounts/${MANAGER}/invitations/inv3`, role: "MANAGER", target: "account" },
    ]);
    expect(JSON.stringify(list)).not.toContain("Main St");
    expect(calls[0]!.headers.authorization).toBe("Bearer ya29.manager-access-token");
    expect(calls[0]!.method).toBe("GET");
  });

  it("accepts and declines by the invitation's own resource name, and refuses any other name before a request", async () => {
    const { manager, calls } = provider([(c) => (c.method === "POST" && c.url.includes("/invitations/") ? { status: 200, body: {} } : undefined)]);
    await manager.acceptInvitation(`accounts/${MANAGER}/invitations/inv1`);
    await manager.declineInvitation(`accounts/${MANAGER}/invitations/inv2`);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${ACCOUNT_MANAGEMENT_BASE}/accounts/${MANAGER}/invitations/inv1:accept`,
      `POST ${ACCOUNT_MANAGEMENT_BASE}/accounts/${MANAGER}/invitations/inv2:decline`,
    ]);
    // An invitation filed under another account is not ours to accept.
    await expect(manager.acceptInvitation("accounts/1234/invitations/inv1")).rejects.toSatisfy(fails("invalid_request"));
    await expect(manager.acceptInvitation("../../locations/1")).rejects.toSatisfy(fails("invalid_request"));
    expect(calls).toHaveLength(2);
  });

  it("reads a location's admins without the owner's email, and maps errors by status", async () => {
    const { manager } = provider([
      (c) =>
        c.url === `${ACCOUNT_MANAGEMENT_BASE}/locations/9876543210/admins`
          ? {
              status: 200,
              body: {
                admins: [
                  { name: "locations/9876543210/admins/a1", admin: "owner@example.test", account: "accounts/111", role: "PRIMARY_OWNER" },
                  { name: "locations/9876543210/admins/a2", admin: "CustomerReady", account: `accounts/${MANAGER}`, role: "MANAGER", pendingInvitation: false },
                ],
              },
            }
          : c.url.includes("/locations/1111111111/admins")
            ? { status: 403, body: { error: { code: 403 } } }
            : undefined,
    ]);
    const admins = await manager.listLocationAdmins("9876543210");
    expect(admins).toEqual([
      { name: "locations/9876543210/admins/a1", account: "accounts/111", role: "PRIMARY_OWNER", pending: false },
      { name: "locations/9876543210/admins/a2", account: `accounts/${MANAGER}`, role: "MANAGER", pending: false },
    ]);
    expect(JSON.stringify(admins)).not.toContain("owner@example.test");
    await expect(manager.listLocationAdmins("1111111111")).rejects.toSatisfy(fails("unauthorized"));
    await expect(manager.listLocationAdmins("not-a-number")).rejects.toSatisfy(fails("invalid_request"));
  });

  it("removes only our own admin entry, and treats an entry already gone as removed", async () => {
    const admins = [
      { name: "locations/9876543210/admins/a1", account: "accounts/111", role: "PRIMARY_OWNER" },
      { name: "locations/9876543210/admins/a2", account: `accounts/${MANAGER}`, role: "MANAGER" },
    ];
    const { manager, calls } = provider([
      (c) => (c.method === "GET" && c.url.endsWith("/locations/9876543210/admins") ? { status: 200, body: { admins } } : undefined),
      (c) => (c.method === "GET" && c.url.endsWith("/locations/5555555555/admins") ? { status: 200, body: { admins: [admins[0]] } } : undefined),
      (c) => (c.method === "DELETE" ? { status: 200, body: {} } : undefined),
    ]);
    expect(await manager.removeManager("9876543210")).toBe("removed");
    const deletes = calls.filter((c) => c.method === "DELETE").map((c) => c.url);
    expect(deletes).toEqual([`${ACCOUNT_MANAGEMENT_BASE}/locations/9876543210/admins/a2`]);
    expect(await manager.removeManager("5555555555")).toBe("already_removed");
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  describe("removal when Google refuses the admin lookup (#753)", () => {
    const lookup = (status: number, list: Route): Route[] => [
      (c) => (c.url.endsWith("/locations/9876543210/admins") ? { status, body: {} } : undefined),
      list,
    ];
    const list =
      (ids: string[], nextPageToken?: string): Route =>
      (c) =>
        c.url.includes(`/v1/accounts/${MANAGER}/locations?`)
          ? { status: 200, body: { locations: ids.map((id) => ({ name: `locations/${id}` })), ...(nextPageToken ? { nextPageToken } : {}) } }
          : undefined;

    it.each([403, 404])("counts it removed on a %i when the whole list does not hold the location", async (status) => {
      const { manager, calls } = provider(lookup(status, list(["5555555555"])));
      expect(await manager.removeManager("9876543210")).toBe("already_removed");
      expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    });

    it("leaves it open while the location is still on the list", async () => {
      const { manager } = provider(lookup(403, list(["9876543210"])));
      await expect(manager.removeManager("9876543210")).rejects.toSatisfy(fails("unauthorized"));
    });

    it("leaves it open when the page limit stops the list short", async () => {
      const { manager } = provider(lookup(404, list(["5555555555"], "more")));
      await expect(manager.removeManager("9876543210")).rejects.toSatisfy(fails("not_found"));
    });

    it("leaves it open, with the lookup's own error, when the list cannot be read", async () => {
      const { manager } = provider(lookup(404, () => ({ status: 500, body: {} })));
      await expect(manager.removeManager("9876543210")).rejects.toSatisfy(fails("not_found"));
    });

    it("does not read the list on an expired token", async () => {
      const { manager, calls } = provider(lookup(401, list([])));
      await expect(manager.removeManager("9876543210")).rejects.toSatisfy(fails("unauthorized"));
      expect(calls.some((c) => c.url.includes(`/accounts/${MANAGER}/locations?`))).toBe(false);
    });
  });

  it("lists the locations our manager account can reach, by id and title only", async () => {
    const { manager, calls } = provider([
      (c) =>
        c.url.includes(`/v1/accounts/${MANAGER}/locations?readMask=name%2Ctitle`)
          ? { status: 200, body: { locations: [{ name: "locations/9876543210", title: "Woodward Plumbing", phoneNumbers: { primaryPhone: "x" } }] } }
          : undefined,
    ]);
    expect(await manager.listManagedLocations()).toEqual([{ locationId: "9876543210", title: "Woodward Plumbing" }]);
    expect(calls[0]!.url).toContain("mybusinessbusinessinformation.googleapis.com");
  });

  it("refuses an unexpected 2xx body rather than returning part of it", async () => {
    const { manager } = provider([(c) => (c.url.includes("/invitations") ? { status: 200, body: { invitations: [{ role: "MANAGER" }] } } : undefined)]);
    await expect(manager.listPendingInvitations()).rejects.toSatisfy(fails("bad_response"));
  });
});

describe("the manager credential's configuration (names only, no values in the repo)", () => {
  it("reads the account id and the invite address, refusing a malformed id", () => {
    expect(readManagerAccount({ [GBP_MANAGER_ACCOUNT_ENV]: " 7777777777 " })).toBe("7777777777");
    expect(() => readManagerAccount({})).toThrow(/GBP_MANAGER_ACCOUNT_ID is not set/);
    expect(() => readManagerAccount({ [GBP_MANAGER_ACCOUNT_ENV]: "accounts/7" })).toThrow(/GBP_MANAGER_ACCOUNT_ID/);
    expect(managerInviteEmail({ [GBP_MANAGER_EMAIL_ENV]: "manager@customerready.test" })).toBe("manager@customerready.test");
    expect(managerInviteEmail({})).toBeNull();
    expect(managerInviteEmail({ [GBP_MANAGER_EMAIL_ENV]: "not an address" })).toBeNull();
  });

  it("refreshes our own manager token and never puts the refresh token in an error", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seen.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ access_token: "ya29.m", expires_in: 3599, scope: "https://www.googleapis.com/auth/business.manage", token_type: "Bearer" }), { status: 200 });
    }) as typeof fetch;
    const oauth = { clientId: "c.apps.googleusercontent.test", clientSecret: "test-only" };
    expect(await managerAccessToken(oauth, { [GBP_MANAGER_REFRESH_TOKEN_ENV]: "1//manager-refresh" }, { fetchImpl })).toBe("ya29.m");
    expect(seen[0]).toContain("grant_type=refresh_token");
    const err = await managerAccessToken(oauth, {}, { fetchImpl }).catch((e: unknown) => e);
    expect(String(err)).toMatch(/GBP_MANAGER_REFRESH_TOKEN is not set/);
    const denied = (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch;
    const e2 = await managerAccessToken(oauth, { [GBP_MANAGER_REFRESH_TOKEN_ENV]: "1//manager-refresh" }, { fetchImpl: denied }).catch((e: unknown) => e);
    expect(String(e2)).not.toContain("1//manager-refresh");
  });
});

describe("fakeGbpManagerProvider", () => {
  it("accepting a seeded invitation makes us a MANAGER on its location, and remove takes us off", async () => {
    const fake = fakeGbpManagerProvider({
      managerAccountId: MANAGER,
      locations: [{ locationId: "9876543210", title: "Woodward Plumbing", owners: ["accounts/111"] }],
      invitations: [{ name: `accounts/${MANAGER}/invitations/inv1`, role: "MANAGER", locationId: "9876543210" }],
    });
    expect(await fake.listManagedLocations()).toEqual([]);
    const [inv] = await fake.listPendingInvitations();
    expect(inv).toEqual({ name: `accounts/${MANAGER}/invitations/inv1`, role: "MANAGER", target: "location", locationTitle: "Woodward Plumbing" });
    await fake.acceptInvitation(inv!.name);
    expect(await fake.listPendingInvitations()).toEqual([]);
    expect(await fake.listManagedLocations()).toEqual([{ locationId: "9876543210", title: "Woodward Plumbing" }]);
    expect((await fake.listLocationAdmins("9876543210")).map((a) => a.role)).toEqual(["PRIMARY_OWNER", "MANAGER"]);
    expect(await fake.removeManager("9876543210")).toBe("removed");
    expect(await fake.removeManager("9876543210")).toBe("already_removed");
    expect(fake.calls.map((c) => c.method)).toEqual(["listManagedLocations", "listPendingInvitations", "acceptInvitation", "listPendingInvitations", "listManagedLocations", "listLocationAdmins", "removeManager", "removeManager"]);
  });

  it("fails the next named call once", async () => {
    const fake = fakeGbpManagerProvider({ managerAccountId: MANAGER });
    fake.failNext("removeManager", "unavailable");
    await expect(fake.removeManager("9876543210")).rejects.toSatisfy(fails("unavailable"));
    expect(await fake.removeManager("9876543210")).toBe("already_removed");
  });
});
