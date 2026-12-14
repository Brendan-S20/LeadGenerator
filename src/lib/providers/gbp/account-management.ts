import { z } from "zod";
import { GbpError } from "./errors";
import { BUSINESS_INFO_BASE, gbpJsonCaller, ACCOUNT_LOCATION_PAGES, type HttpGbpOptions } from "./http";
import { refreshAccessToken, type GbpOAuthConfig } from "./oauth";

/**
 * The Account Management adapter: the manager model (compliance finding 4 on
 * PR #147, Brendan's decision of 2026-11-10, INV-5).
 *
 * The owner invites CustomerReady's own Google account as Manager on their
 * Business Profile. We list the invitations sent to that account, accept one
 * as that account, and remove that account from the location on disconnect.
 * Every call carries CustomerReady's manager credential. The signing owner's
 * own OAuth token is never requested, held or used.
 *
 * Built from Google's published Account Management API v1 reference and
 * tested against a mocked Google only. No test, and no path that runs while
 * `GBP_ENABLED` is false, reaches Google: the app layer checks the flag before
 * it builds this adapter, and the only flag-off caller (disconnect) reaches
 * here only for an accepted relationship, which cannot exist while the flag is
 * off.
 *
 * Personal data stays out: an invitation's address and an admin's email or
 * display name are parsed and dropped. The location title is returned for
 * in-memory matching only and is never persisted by a caller (INV-6).
 */

export const ACCOUNT_MANAGEMENT_BASE = "https://mybusinessaccountmanagement.googleapis.com/v1";

/** Env names only. The values live in the environment, never in the repo. */
export const GBP_MANAGER_ACCOUNT_ENV = "GBP_MANAGER_ACCOUNT_ID";
export const GBP_MANAGER_EMAIL_ENV = "GBP_MANAGER_EMAIL";
export const GBP_MANAGER_REFRESH_TOKEN_ENV = "GBP_MANAGER_REFRESH_TOKEN";

export type GbpAdminRole = "PRIMARY_OWNER" | "OWNER" | "MANAGER" | "SITE_MANAGER";

/** An invitation sent to our manager account. `locationTitle` is for matching in memory, never stored. */
export interface GbpInvitation {
  readonly name: string;
  readonly role: GbpAdminRole;
  readonly target: "location" | "account";
  readonly locationTitle?: string;
}

/** One admin of a location: its resource name, the Google account it belongs to, and its role. No email or name. */
export interface GbpLocationAdmin {
  readonly name: string;
  readonly account?: string;
  readonly role: GbpAdminRole;
  readonly pending: boolean;
}

export interface GbpManagedLocation {
  readonly locationId: string;
  readonly title: string;
}

export interface GbpManagerProvider {
  /** Our manager account's numeric id, the `accounts/{id}` every call is made as. */
  readonly managerAccountId: string;
  listPendingInvitations(): Promise<GbpInvitation[]>;
  acceptInvitation(name: string): Promise<void>;
  declineInvitation(name: string): Promise<void>;
  /** The locations our manager account can reach, by id and title. */
  listManagedLocations(): Promise<GbpManagedLocation[]>;
  listLocationAdmins(locationId: string): Promise<GbpLocationAdmin[]>;
  /** Takes our manager account off the location. `already_removed` when it is not an admin there. */
  removeManager(locationId: string): Promise<"removed" | "already_removed">;
}

const ID = /^\d{1,32}$/;
const ROLE = z.enum(["PRIMARY_OWNER", "OWNER", "MANAGER", "SITE_MANAGER", "ADMIN_ROLE_UNSPECIFIED"]);

const Invitation = z
  .object({
    name: z.string().regex(/^accounts\/\d{1,32}\/invitations\/[A-Za-z0-9_-]{1,128}$/),
    role: ROLE,
    targetType: z.string().optional(),
    targetLocation: z.object({ locationName: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();
const InvitationList = z.object({ invitations: z.array(Invitation).default([]) }).passthrough();

const Admin = z
  .object({
    name: z.string().regex(/^locations\/\d{1,32}\/admins\/[A-Za-z0-9_-]{1,128}$/),
    account: z.string().optional(),
    role: ROLE,
    pendingInvitation: z.boolean().optional(),
  })
  .passthrough();
const AdminList = z.object({ admins: z.array(Admin).default([]) }).passthrough();

const LocationList = z
  .object({
    locations: z.array(z.object({ name: z.string().regex(/^locations\/\d{1,32}$/), title: z.string().default("") }).passthrough()).default([]),
    nextPageToken: z.string().optional(),
  })
  .passthrough();

export interface HttpGbpManagerOptions extends HttpGbpOptions {
  readonly managerAccountId: string;
}

export function httpGbpManagerProvider(options: HttpGbpManagerOptions): GbpManagerProvider {
  if (!ID.test(options.managerAccountId)) throw new GbpError("invalid_request", "the manager account id must be numeric");
  const call = gbpJsonCaller(options);
  const own = new RegExp(`^accounts/${options.managerAccountId}/invitations/[A-Za-z0-9_-]{1,128}$`);
  const checkInvitation = (name: string) => {
    if (!own.test(name)) throw new GbpError("invalid_request", "not an invitation sent to our manager account");
  };
  const checkLocation = (locationId: string) => {
    if (!ID.test(locationId)) throw new GbpError("invalid_request", "location ids must be numeric");
  };
  const admins = async (locationId: string): Promise<GbpLocationAdmin[]> => {
    checkLocation(locationId);
    const body = await call(`${ACCOUNT_MANAGEMENT_BASE}/locations/${locationId}/admins`, AdminList);
    return body.admins
      .filter((a) => a.role !== "ADMIN_ROLE_UNSPECIFIED")
      .map((a) => ({ name: a.name, ...(a.account ? { account: a.account } : {}), role: a.role as GbpAdminRole, pending: a.pendingInvitation ?? false }));
  };

  /** `complete` is false when the page limit stopped the read short, so an absent location proves nothing. */
  const managedLocations = async (): Promise<{ locations: GbpManagedLocation[]; complete: boolean }> => {
    const locations: GbpManagedLocation[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < ACCOUNT_LOCATION_PAGES; page++) {
      const url =
        `${BUSINESS_INFO_BASE}/accounts/${options.managerAccountId}/locations?readMask=${encodeURIComponent("name,title")}&pageSize=100` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
      const body = await call(url, LocationList);
      for (const l of body.locations) locations.push({ locationId: l.name.slice("locations/".length), title: l.title.trim() });
      if (!body.nextPageToken) return { locations, complete: true };
      pageToken = body.nextPageToken;
    }
    return { locations, complete: false };
  };

  return {
    managerAccountId: options.managerAccountId,

    async listPendingInvitations() {
      const body = await call(`${ACCOUNT_MANAGEMENT_BASE}/accounts/${options.managerAccountId}/invitations`, InvitationList);
      return body.invitations
        .filter((i) => i.role !== "ADMIN_ROLE_UNSPECIFIED")
        .map((i): GbpInvitation => {
          const target = i.targetType === "ACCOUNTS_ONLY" || !i.targetLocation ? "account" : "location";
          const title = i.targetLocation?.locationName?.trim();
          return { name: i.name, role: i.role as GbpAdminRole, target, ...(target === "location" && title ? { locationTitle: title } : {}) };
        });
    },

    async acceptInvitation(name) {
      checkInvitation(name);
      await call(`${ACCOUNT_MANAGEMENT_BASE}/${name}:accept`, z.unknown(), { method: "POST", body: {} });
    },

    async declineInvitation(name) {
      checkInvitation(name);
      await call(`${ACCOUNT_MANAGEMENT_BASE}/${name}:decline`, z.unknown(), { method: "POST", body: {} });
    },

    async listManagedLocations() {
      return (await managedLocations()).locations;
    },

    listLocationAdmins: admins,

    async removeManager(locationId) {
      let listed: GbpLocationAdmin[];
      try {
        listed = await admins(locationId);
      } catch (e) {
        // Once we are off a location (a removal by hand), Google may refuse to say who manages it (#753).
        // Our own list settles that, and only when all of it was read.
        if (!(e instanceof GbpError && (e.status === 403 || e.status === 404))) throw e;
        const ours = await managedLocations().catch(() => null);
        if (ours?.complete && !ours.locations.some((l) => l.locationId === locationId)) return "already_removed";
        throw e;
      }
      const ours = listed.find((a) => a.account === `accounts/${options.managerAccountId}`);
      if (!ours) return "already_removed";
      try {
        await call(`${ACCOUNT_MANAGEMENT_BASE}/${ours.name}`, z.unknown(), { method: "DELETE" });
      } catch (e) {
        if (e instanceof GbpError && e.kind === "not_found") return "already_removed";
        throw e;
      }
      return "removed";
    },
  };
}

/** Our manager account's numeric id. Throws, naming only the variable, when it is missing or malformed. */
export function readManagerAccount(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const value = (env[GBP_MANAGER_ACCOUNT_ENV] ?? "").trim();
  if (!value) throw new GbpError("invalid_request", `${GBP_MANAGER_ACCOUNT_ENV} is not set`);
  if (!ID.test(value)) throw new GbpError("invalid_request", `${GBP_MANAGER_ACCOUNT_ENV} must be the numeric account id`);
  return value;
}

/** The address an owner types into Google's invite form, or null while it is not configured. */
export function managerInviteEmail(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const value = (env[GBP_MANAGER_EMAIL_ENV] ?? "").trim();
  return /^[^\s@]{1,64}@[^\s@]{1,253}\.[a-z]{2,24}$/i.test(value) ? value : null;
}

/**
 * An access token for our own manager account, from its refresh token in the
 * environment. Read at call time and never returned or logged; an error names
 * only the variable.
 */
export async function managerAccessToken(
  oauth: Pick<GbpOAuthConfig, "clientId" | "clientSecret">,
  env: Readonly<Record<string, string | undefined>> = process.env,
  opts: { fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<string> {
  const refresh = (env[GBP_MANAGER_REFRESH_TOKEN_ENV] ?? "").trim();
  if (!refresh) throw new GbpError("invalid_request", `${GBP_MANAGER_REFRESH_TOKEN_ENV} is not set`);
  return (await refreshAccessToken(oauth, refresh, opts)).accessToken;
}
