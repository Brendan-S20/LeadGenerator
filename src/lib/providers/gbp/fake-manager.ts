import type { GbpAdminRole, GbpInvitation, GbpLocationAdmin, GbpManagedLocation, GbpManagerProvider } from "./account-management";
import { GbpError } from "./errors";

/**
 * An in-memory Account Management API for tests (the manager model, finding 4
 * on PR #147). Each seeded invitation names the location it is for, so
 * accepting it adds our manager account to that location's admins as Manager,
 * the way Google does. Every call is recorded by method name. Everything here
 * is built in code; nothing is Business Profile Content (INV-21, INV-22).
 */

type Method = Exclude<keyof GbpManagerProvider, "managerAccountId">;

export interface FakeManagerSeed {
  readonly managerAccountId: string;
  readonly locations?: ReadonlyArray<{ locationId: string; title: string; owners?: readonly string[] }>;
  readonly invitations?: ReadonlyArray<{ name: string; role: GbpAdminRole; locationId?: string; target?: "location" | "account" }>;
}

export interface FakeGbpManager extends GbpManagerProvider {
  readonly calls: Array<{ method: Method; arg?: string }>;
  /** Makes the next call to `method` fail with `kind`, once. */
  failNext(method: Method, kind: GbpError["kind"]): void;
  /** Adds an invitation, as an owner sending one would. */
  invite(inv: { name: string; role: GbpAdminRole; locationId?: string; target?: "location" | "account" }): void;
  /** Sets a location's admins directly, for a test that needs an odd shape (no owner left, or us as owner). */
  setAdmins(locationId: string, admins: GbpLocationAdmin[]): void;
}

export function fakeGbpManagerProvider(seed: FakeManagerSeed): FakeGbpManager {
  const me = `accounts/${seed.managerAccountId}`;
  const titles = new Map<string, string>();
  const admins = new Map<string, GbpLocationAdmin[]>();
  for (const l of seed.locations ?? []) {
    titles.set(l.locationId, l.title);
    admins.set(
      l.locationId,
      (l.owners ?? ["accounts/100000001"]).map((account, i) => ({ name: `locations/${l.locationId}/admins/o${i}`, account, role: i === 0 ? "PRIMARY_OWNER" : "OWNER", pending: false })),
    );
  }
  const invitations = [...(seed.invitations ?? [])];
  const calls: FakeGbpManager["calls"] = [];
  const failures = new Map<Method, GbpError["kind"]>();

  const enter = (method: Method, arg?: string) => {
    calls.push(arg === undefined ? { method } : { method, arg });
    const kind = failures.get(method);
    if (kind) {
      failures.delete(method);
      throw new GbpError(kind, `fake failure: ${kind}`);
    }
  };
  const take = (name: string) => {
    const i = invitations.findIndex((inv) => inv.name === name);
    if (i < 0) throw new GbpError("not_found", "no such invitation", 404);
    return invitations.splice(i, 1)[0]!;
  };

  return {
    managerAccountId: seed.managerAccountId,
    calls,
    failNext(method, kind) {
      failures.set(method, kind);
    },
    invite(inv) {
      invitations.push(inv);
    },
    setAdmins(locationId, list) {
      admins.set(locationId, list);
    },
    async listPendingInvitations() {
      enter("listPendingInvitations");
      return invitations.map((inv): GbpInvitation => {
        const target = inv.target ?? "location";
        const title = inv.locationId ? titles.get(inv.locationId) : undefined;
        return { name: inv.name, role: inv.role, target, ...(target === "location" && title ? { locationTitle: title } : {}) };
      });
    },
    async acceptInvitation(name) {
      enter("acceptInvitation", name);
      const inv = take(name);
      if (inv.locationId) {
        const list = admins.get(inv.locationId) ?? [];
        admins.set(inv.locationId, [...list, { name: `locations/${inv.locationId}/admins/cr`, account: me, role: inv.role, pending: false }]);
      }
    },
    async declineInvitation(name) {
      enter("declineInvitation", name);
      take(name);
    },
    async listManagedLocations() {
      enter("listManagedLocations");
      const out: GbpManagedLocation[] = [];
      for (const [locationId, list] of admins) {
        if (list.some((a) => a.account === me && !a.pending)) out.push({ locationId, title: titles.get(locationId) ?? "" });
      }
      return out;
    },
    async listLocationAdmins(locationId) {
      enter("listLocationAdmins", locationId);
      const list = admins.get(locationId);
      if (!list || !list.some((a) => a.account === me)) throw new GbpError("unauthorized", "the manager account cannot see this location", 403);
      return list.map((a) => ({ ...a }));
    },
    async removeManager(locationId) {
      enter("removeManager", locationId);
      const list = admins.get(locationId) ?? [];
      if (!list.some((a) => a.account === me)) return "already_removed";
      admins.set(
        locationId,
        list.filter((a) => a.account !== me),
      );
      return "removed";
    },
  };
}
