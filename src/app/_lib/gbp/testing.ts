/**
 * Test support for the Business Profile app layer (issue #64). No application
 * file imports it. Every location and review is built in code, never read
 * from a committed fixture (INV-21, INV-22).
 */
import { createHmac } from "node:crypto";
import type { Fingerprint } from "@/lib/providers/gbp";
import { fakeGbpManagerProvider, fakeGbpProvider, type FakeGbp, type FakeGbpManager } from "@/lib/providers/gbp";
import type { GbpAdminRole } from "@/lib/providers/gbp";
import type { GbpLocation, GbpReviewPage } from "@/lib/providers/types";
import type { GbpConnectClass } from "./consent";
import { pollManagerInvitations, recordInviteSent, type ManagerAdapters } from "./manager";
import { memoryGbpStore, type GbpStore } from "./store";

/** CustomerReady's own manager account in the tests. Every ref's accountId is this account (the manager model). */
export const MANAGER_ACCOUNT = "1234567890";
export const REF = { accountId: MANAGER_ACCOUNT, locationId: "9876543210" } as const;
export const SLUG = "woodward-plumbing";
export const BUSINESS_NAME = "Woodward Plumbing";
export const INVITATION = `accounts/${MANAGER_ACCOUNT}/invitations/inv1`;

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


/**
 * A mocked Google for the manager model: the Account Management fake holding
 * the test location (owned by the client) and, by default, one Manager
 * invitation to our account for it; and the Business Information fake that
 * reads that location as our manager account. `fetchImpl` records any HTTP
 * attempt, and every test expects it to stay empty.
 */
export function managerGoogle(opts: { role?: GbpAdminRole; invite?: boolean; locations?: GbpLocation[] } = {}) {
  const http: string[] = [];
  const manager: FakeGbpManager = fakeGbpManagerProvider({
    managerAccountId: MANAGER_ACCOUNT,
    locations: [{ locationId: REF.locationId, title: BUSINESS_NAME, owners: ["accounts/555000111"] }],
    invitations: opts.invite === false ? [] : [{ name: INVITATION, role: opts.role ?? "MANAGER", locationId: REF.locationId }],
  });
  const gbp: FakeGbp = fakeGbpProvider({ locations: opts.locations ?? [LOCATION], reviews: { [`${REF.accountId}/${REF.locationId}`]: reviewPage() } });
  let built = 0;
  const adapters = (): ManagerAdapters => {
    built++;
    return { manager, gbp };
  };
  const fetchImpl = (async (input: RequestInfo | URL) => {
    http.push(String(input));
    throw new Error("no test reaches Google");
  }) as typeof fetch;
  return { manager, gbp, adapters, http, fetchImpl, built: () => built };
}

/** The tenant's confirmed business name, as the poller reads it. */
export const namesOf =
  (names: Readonly<Record<string, string>> = { [SLUG]: BUSINESS_NAME }) =>
  async (slug: string) =>
    names[slug] ?? null;

/** The change notice can be sent: what a test passes to let a profile write through (`owner-notices/gate.ts`). */
export const noticeReady = async () => true;

/** A recorded business type that is not a health practice (INV-12). */
export const tradesPack = async () => "trades_replacement";

/** A plan that may connect a profile. */
export const growthPlan = async () => ({ state: "active", tier: "growth" }) as const;

/**
 * A tenant connected through the manager model, end to end against the fakes:
 * the owner says they sent the invitation, the poller accepts and checks it.
 */
export async function connectedManager(opts: { store?: GbpStore; classes?: readonly GbpConnectClass[]; now?: Date } = {}) {
  const store = opts.store ?? memoryGbpStore();
  const google = managerGoogle();
  const now = () => opts.now ?? new Date("2026-11-09T15:00:00Z");
  const sent = await recordInviteSent(
    { tenantSlug: SLUG, invitedBy: "owner:acct_owner", classes: opts.classes ?? ["profile_info", "site_reviews"], allowDraftCopy: true },
    { enabled: true, store, now, packOf: tradesPack },
  );
  if (!sent.ok) throw new Error(sent.reason);
  const polled = await pollManagerInvitations({ enabled: true, store, adapters: google.adapters, businessNameOf: namesOf(), planOf: growthPlan, now });
  if (polled.status !== "polled" || polled.accepted !== 1) throw new Error(`not accepted: ${JSON.stringify(polled)}`);
  const [connection] = await store.connections(SLUG);
  return { store, connection: connection!, gbp: google.gbp, manager: google.manager, google };
}

/** The drift check's keyed `seen`, under a test-only key. */
export const testFingerprint: Fingerprint = (payload) => createHmac("sha256", "test-only-drift-key").update(payload).digest("hex");
