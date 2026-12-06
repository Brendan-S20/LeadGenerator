import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #470, multi-location end to end on fakes: the signed-in Command owner
 * adds a location through the /account server actions, reads it on /account
 * (the real page), and the tenant site route serves that location's own page.
 * Location 1's typed profile id is the one a fake Google connects through the
 * manager flow.
 *
 * The one gap, pinned below: a tenant holds at most one open manager
 * invitation (0051 `gbp_manager_invites_open_tenant`), so location 2's profile
 * id is saved but gets no connection of its own.
 *
 * LOCATIONS_LIVE is mocked on for this file only and GBP_ENABLED stays false
 * (the GBP steps pass `enabled`). No request leaves the process: `fetch` is
 * replaced with one that records and throws.
 */

vi.mock("@/app/_lib/locations/flag", () => ({ LOCATIONS_LIVE: true }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const SLUG = "vandenberg-roofing";
const ACCOUNT = "acct_e2elocationsowner00000";
const OWNER = "owner@vandenberg.test";
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "vandenberg-roofing", accountId: "acct_e2elocationsowner00000", email: "owner@vandenberg.test" }),
}));

const pinned = vi.hoisted(() => {
  const keys = ["DATA_BACKEND", "NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_FACT_CONFIRM_DIR", "NORTHLIGHT_CHECKOUT_CONTEXT_DIR", "NORTHLIGHT_OUTBOX_DIR", "PREVIEW_SHARE_SECRET"] as const;
  const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.DATA_BACKEND = "files";
  return { keys, previous };
});

const { setProviders } = await import("@/lib/providers");
const { fakeModelProvider } = await import("@/lib/providers/models/fake");
const { BusinessFacts } = await import("@/lib/schemas/site");
const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
const { requestSite } = await import("@/app/_lib/sites/generate");
const sitesStore = await import("@/app/_lib/sites/store");
const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
const { memoryLocationsStore, setLocationsStoreForTests } = await import("@/app/_lib/locations/store");
const { GBP_ENABLED } = await import("@/app/_lib/gbp/flag");
const { pollManagerInvitations, recordInviteSent } = await import("@/app/_lib/gbp/manager");
const { memoryGbpStore } = await import("@/app/_lib/gbp/store");
const { syncReviews } = await import("@/app/_lib/gbp/sync");
const { MANAGER_ACCOUNT, reviewPage } = await import("@/app/_lib/gbp/testing");
const { fakeGbpManagerProvider, fakeGbpProvider } = await import("@/lib/providers/gbp");
const { saveMainProfileAction, saveSecondLocationAction } = await import("./locations-actions");
const siteRoute = await import("@/app/site/[[...path]]/route");
const { default: AccountPage } = await import("./page");

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const PROFILE_1 = "1111111111";
const PROFILE_2 = "2222222222";
const SECOND = { name: "Vandenberg Roofing", city: "Ann Arbor", region: "MI", phone: "734-555-0199", gbp: `locations/${PROFILE_2}` };
const NOW = () => new Date("2026-12-06T15:00:00Z");
const TIMEOUT_MS = 60_000;

let template: string;
let dir: string;
let http: string[];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), "northlight-locations-e2e-template-"));
  const roots = { prospectsRoot: join(template, "prospects"), sitesRoot: join(template, "sites") };
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  await sitesStore.saveProspect({ slug: SLUG, facts, proof: parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) }, roots);
  setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const outcome = await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 });
  if (outcome.status !== "ready") throw new Error(`fixture generation did not finish: ${outcome.status}`);
}, TIMEOUT_MS);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-locations-e2e-"));
  cpSync(join(template, "prospects"), join(dir, "prospects"), { recursive: true });
  cpSync(join(template, "sites"), join(dir, "sites"), { recursive: true });
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_FACT_CONFIRM_DIR = join(dir, "facts");
  process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR = join(dir, "checkout");
  process.env.NORTHLIGHT_OUTBOX_DIR = join(dir, "outbox");
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  setLocationsStoreForTests(memoryLocationsStore());
  await overwriteSubscription({
    ...emptySubscription(SLUG),
    state: "active",
    tier: "command",
    accountId: ACCOUNT,
    ownerEmail: OWNER,
    claimedAt: "2026-10-01T12:00:00.000Z",
    startedAt: "2026-10-01T12:00:00.000Z",
    publishedAt: "2026-10-01T12:00:00.000Z",
  });
  http = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    http.push(String(input));
    throw new Error("no test reaches the network");
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setLocationsStoreForTests(null);
  rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  rmSync(template, { recursive: true, force: true });
  for (const key of pinned.keys) {
    const value = pinned.previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** Runs a server action and returns where it redirected. */
async function act(action: (form: FormData) => Promise<void>, fields: Record<string, string>): Promise<string> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  try {
    await action(form);
  } catch (e) {
    const to = (e as { to?: string }).to;
    if (to) return to;
    throw e;
  }
  throw new Error("the action did not redirect");
}

/** The signed-in owner's /account, on the tab that holds the locations section. */
async function accountPage(locations?: string): Promise<string> {
  return renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({ tab: "site", ...(locations ? { locations } : {}) }) })).replace(/&#x27;/g, "'");
}

const ownerList = (html: string) => [...html.matchAll(/<li class="lc-item" data-position="\d">([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " "));

/** The tenant site route on the published host. */
async function served(path: string): Promise<{ status: number; html: string }> {
  const host = `${SLUG}.customerready.app`;
  const headers = new Headers({ host, "x-northlight-host": host, "x-northlight-slug": SLUG });
  const segments = path.split("/").filter(Boolean);
  const res = await siteRoute.GET(new NextRequest(new URL(`http://${host}${path}`), { headers }), { params: Promise.resolve({ path: segments.length ? segments : undefined }) });
  return { status: res.status, html: await res.text() };
}

const mainOf = (html: string) => /<main id="main">([\s\S]*?)<\/main>/.exec(html)?.[1] ?? "";

/** A fake Google holding both profiles under the one business name, with one Manager invitation per profile. */
function fakeGoogle() {
  const manager = fakeGbpManagerProvider({
    managerAccountId: MANAGER_ACCOUNT,
    locations: [PROFILE_1, PROFILE_2].map((locationId) => ({ locationId, title: "Vandenberg Roofing", owners: ["accounts/555000111"] })),
    invitations: [{ name: `accounts/${MANAGER_ACCOUNT}/invitations/first`, role: "MANAGER", locationId: PROFILE_1 }],
  });
  const ref = { accountId: MANAGER_ACCOUNT, locationId: PROFILE_1 };
  const gbp = fakeGbpProvider({
    locations: [{ ref, title: "Vandenberg Roofing", primaryPhone: "(313) 884-0142", hours: {}, newReviewUri: "https://g.page/r/CabcDEF123456/review", mapsUri: "https://maps.google.com/maps?cid=1" }],
    reviews: { [`${MANAGER_ACCOUNT}/${PROFILE_1}`]: reviewPage() },
  });
  return { manager, gbp };
}

describe("issue #470: multi-location end to end on fakes", () => {
  it(
    "a location added on /account is listed there and gets its own page, and so does location 1",
    async () => {
      expect(ownerList(await accountPage())).toHaveLength(1);
      expect((await served("/locations/ann-arbor")).status).toBe(404);

      expect(await act(saveMainProfileAction, { gbp: `locations/${PROFILE_1}` })).toBe("/account?locations=profile_saved#locations");
      expect(await act(saveSecondLocationAction, SECOND)).toBe("/account?locations=saved#locations");

      const html = await accountPage("saved");
      expect(html).toContain("Location 2 is saved.");
      const [first, second] = ownerList(html);
      expect(ownerList(html)).toHaveLength(2);
      expect(first).toMatch(/Location 1: Vandenberg Roofing, Grosse Pointe Woods, MI[\s\S]*\(313\) 884-0142[\s\S]*locations\/1111111111/);
      expect(second).toMatch(/Location 2: Vandenberg Roofing, Ann Arbor, MI[\s\S]*\(734\) 555-0199[\s\S]*locations\/2222222222/);

      const pages = [
        { path: "/locations/ann-arbor", city: "Ann Arbor", own: "7345550199", other: "3138840142" },
        { path: "/locations/grosse-pointe-woods", city: "Grosse Pointe Woods", own: "3138840142", other: "7345550199" },
      ];
      for (const p of pages) {
        const res = await served(p.path);
        expect(res.status, p.path).toBe(200);
        expect(res.html).toContain(`<title>Vandenberg Roofing in ${p.city}, MI</title>`);
        expect(mainOf(res.html)).toContain(`Vandenberg Roofing in ${p.city}</h1>`);
        expect(mainOf(res.html)).toContain(`href="tel:${p.own}"`);
        expect(mainOf(res.html)).not.toContain(p.other);
        expect(res.html).not.toContain("19340 Mack Ave");
        expect(res.html).not.toContain(PROFILE_1);
        expect(res.html).not.toContain(PROFILE_2);
        expect(res.html).not.toContain("<script");
      }
      expect(http).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it(
    "location 1's saved profile id is the one the fake Google connects; location 2 cannot get its own connection yet",
    async () => {
      await act(saveMainProfileAction, { gbp: `locations/${PROFILE_1}` });
      await act(saveSecondLocationAction, SECOND);
      const [first, second] = ownerList(await accountPage());

      const store = memoryGbpStore();
      const google = fakeGoogle();
      const deps = { enabled: true, store, now: NOW };
      const send = () => recordInviteSent({ tenantSlug: SLUG, invitedBy: `owner:${ACCOUNT}`, classes: ["site_reviews"], allowDraftCopy: true }, deps);
      const poll = () => pollManagerInvitations({ ...deps, adapters: () => google, businessNameOf: async () => "Vandenberg Roofing" });

      expect(GBP_ENABLED).toBe(false);
      expect((await send()).ok).toBe(true);
      expect(await poll()).toMatchObject({ accepted: 1, declined: 0, failed: 0 });
      const [connection, ...rest] = await store.connections(SLUG);
      expect(rest).toEqual([]);
      expect(first).toContain(`locations/${connection!.ref.locationId}`);
      expect(second).not.toContain(`locations/${connection!.ref.locationId}`);
      expect(await syncReviews(connection!, { enabled: true, store, gbp: google.gbp, now: NOW })).toMatchObject({ status: "synced" });

      // The gap: the owner's invitation for the second profile is refused, and one sent at Google anyway matches nothing.
      expect(await send()).toEqual({ ok: false, reason: "already_open" });
      google.manager.invite({ name: `accounts/${MANAGER_ACCOUNT}/invitations/second`, role: "MANAGER", locationId: PROFILE_2 });
      expect(await poll()).toMatchObject({ accepted: 0, unmatched: 1 });
      expect(await store.liveConnectionForLocation(PROFILE_2)).toBeNull();
      expect(http).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
