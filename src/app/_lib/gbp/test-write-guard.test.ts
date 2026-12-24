import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpGbpProvider } from "@/lib/providers/gbp";
import { GRANT, locationBody, mockFetch } from "@/lib/providers/gbp/mock-google";
import { GBP_ENABLED } from "./flag";
import { memoryGbpStore } from "./store";
import { previewProfileSync, syncProfile, type ProfileSyncArgs } from "./sync";
import { GOOGLE_REPLY_TEST_PIN, GOOGLE_TEST_PIN, guardTestWrites, type GoogleTestPin } from "./test-write-guard";
import { connectedManager, REF, SLUG, noticeReady } from "./testing";
import { liveManagerAdapters } from "./wiring";

/**
 * The safety proof for the first real Google test (issue #64), against a
 * mocked Google: the real adapter, the real sync and the real consent path,
 * with every request recorded. Hours and names here are invented.
 */

const before = { mon: "9:00-17:00", tue: "9:00-17:00", wed: "9:00-17:00", thu: "9:00-17:00", fri: "9:00-17:00", sat: "closed", sun: "closed" };
const test = { ...before, fri: "9:00-16:30" };
const TITLE = "Real Consulting Firm";
const PIN: GoogleTestPin = { locationId: REF.locationId, title: TITLE, before, test };
const REAL_PHONE = "(313) 555-0100";
const REAL_SITE = "https://real-firm.test/";
/** Made-up facts of the kind the roofing test site holds. */
const ROOFING = { phone: "313-555-0199", hours: { mon: "7:00-18:00", tue: "7:00-18:00", wed: "7:00-18:00", thu: "7:00-18:00", fri: "7:00-18:00", sat: "8:00-12:00", sun: "closed" }, serviceArea: ["Detroit"], services: [] };
const ROOFING_SITE = "https://brendan-test-roofing.customerready.app/";

type Period = { openDay: string; openTime: { hours?: number; minutes?: number }; closeDay: string; closeTime: { hours?: number; minutes?: number } };
const NAMES = { mon: "MONDAY", tue: "TUESDAY", wed: "WEDNESDAY", thu: "THURSDAY", fri: "FRIDAY", sat: "SATURDAY", sun: "SUNDAY" } as const;
const periodsOf = (hours: Record<string, string>): Period[] =>
  Object.entries(hours).flatMap(([d, v]) => {
    if (v === "closed") return [];
    const [open, close] = v.split("-").map((t) => {
      const [h, m] = t.split(":").map(Number);
      return { hours: h, ...(m ? { minutes: m } : {}) };
    });
    const day = NAMES[d as keyof typeof NAMES];
    return [{ openDay: day, openTime: open!, closeDay: day, closeTime: close! }];
  });

/** A Google that holds one real profile and keeps the hours it is sent. */
function google(over: { title?: string; hours?: Record<string, string> } = {}) {
  let periods: unknown = periodsOf(over.hours ?? before);
  const body = () => locationBody({ title: over.title ?? TITLE, phoneNumbers: { primaryPhone: REAL_PHONE }, websiteUri: REAL_SITE, regularHours: { periods } });
  const mock = mockFetch([
    (c) => (c.method === "PATCH" ? ((periods = (JSON.parse(c.body!) as { regularHours?: { periods: unknown } }).regularHours?.periods ?? periods), { status: 200, body: {} }) : undefined),
    (c) => (c.url.includes(":getGoogleUpdated") ? { status: 200, body: { diffMask: "" } } : undefined),
    (c) => (c.method === "GET" ? { status: 200, body: body() } : undefined),
    () => ({ status: 200, body: { name: "x" } }),
  ]);
  return { real: httpGbpProvider({ accessToken: async () => "t", fetchImpl: mock.fetchImpl }), writes: () => mock.calls.filter((c) => c.method !== "GET") };
}

async function setup(pin: GoogleTestPin | null, over: Parameters<typeof google>[0] = {}) {
  const g = google(over);
  const { store, connection } = await connectedManager({ store: memoryGbpStore() });
  const deps = { enabled: true, noticeReady, store, gbp: guardTestWrites(g.real, { pin, live: false }) };
  /** The owner sees the plan and approves exactly it. */
  const approve = async (args: Omit<ProfileSyncArgs, "connection">) => {
    const p = await previewProfileSync({ connection, ...args }, deps);
    if (p.status !== "preview") throw new Error(p.status);
    return { fields: p.plan.changes.map((c) => c.field), run: () => syncProfile({ connection, ...args, approvedPlanId: p.planId }, deps) };
  };
  return { ...g, store, approve, gbp: deps.gbp };
}
const all = new Set(["phone", "hours"]);
const facts = (hours: Record<string, string>) => ({ phone: REAL_PHONE, hours, serviceArea: [], services: [] });

afterEach(() => vi.unstubAllEnvs());

describe("the pinned test on a mocked Google", () => {
  it("writes one request holding only the hours, then puts the old hours back", async () => {
    const s = await setup(PIN);
    const go = await s.approve({ facts: facts(test), confirmed: all });
    expect(go.fields).toEqual(["hours"]);
    expect((await go.run()).status).toBe("written");
    const back = await s.approve({ facts: facts(before), confirmed: all });
    expect(back.fields).toEqual(["hours"]);
    expect((await back.run()).status).toBe("written");

    expect(s.writes()).toHaveLength(2);
    for (const [i, hours] of [test, before].entries()) {
      const w = s.writes()[i]!;
      const url = new URL(w.url);
      expect(w.method).toBe("PATCH");
      expect(url.pathname.endsWith(`/locations/${REF.locationId}`)).toBe(true);
      expect(url.searchParams.get("updateMask")).toBe("regularHours");
      const sent = JSON.parse(w.body!) as { regularHours: { periods: Period[] } };
      expect(Object.keys(sent)).toEqual(["regularHours"]);
      const norm = (p: Period[]) => p.map((x) => [x.openDay, x.openTime.hours ?? 0, x.openTime.minutes ?? 0, x.closeDay, x.closeTime.hours ?? 0, x.closeTime.minutes ?? 0]);
      expect(norm(sent.regularHours.periods)).toEqual(norm(periodsOf(hours)));
    }
  });
});

describe("the made-up roofing facts cannot reach a real profile", () => {
  it.each([["no pin", null], ["the pin", PIN]] as const)("with %s, an approved plan of all three fields writes nothing", async (_n, pin) => {
    const s = await setup(pin);
    const plan = await s.approve({ facts: ROOFING, confirmed: all, publishedSiteUrl: ROOFING_SITE });
    // Without the guard these three would go to Google together.
    expect(plan.fields).toEqual(["phone", "hours", "websiteUri"]);
    await expect(plan.run()).rejects.toThrow(/Nothing was written/);
    expect(s.writes()).toEqual([]);
    expect(await s.store.actions(SLUG)).toEqual([]);
  });

  it.each([
    ["the phone beside the right hours", { facts: { ...facts(test), phone: ROOFING.phone }, confirmed: all }],
    ["the website beside the right hours", { facts: facts(test), confirmed: all, publishedSiteUrl: ROOFING_SITE }],
    ["the phone alone", { facts: ROOFING, confirmed: new Set(["phone"]) }],
    ["the website alone", { facts: ROOFING, confirmed: new Set<string>(), publishedSiteUrl: ROOFING_SITE }],
    ["the roofing hours alone", { facts: ROOFING, confirmed: new Set(["hours"]) }],
    ["the right day, wrong time", { facts: facts({ ...before, fri: "9:00-16:00" }), confirmed: all }],
    ["a second day", { facts: facts({ ...test, thu: "9:00-16:30" }), confirmed: all }],
  ])("refuses the whole write for %s", async (_n, args) => {
    const s = await setup(PIN);
    await expect((await s.approve(args)).run()).rejects.toThrow(/Nothing was written/);
    expect(s.writes()).toEqual([]);
    expect(await s.store.actions(SLUG)).toEqual([]);
  });
});

describe("the pin itself", () => {
  it.each([
    ["another profile", { ...PIN, locationId: "111" }, {}],
    ["another name on Google", PIN, { title: "Someone Else" }],
    ["hours edited on Google since", PIN, { hours: { ...before, mon: "10:00-17:00" } }],
    ["a pin that changes nothing", { ...PIN, before: test }, {}],
    ["a pin that changes two days", { ...PIN, before: { ...before, mon: "closed" } }, {}],
    ["a pin with a day missing", { ...PIN, before: { ...before, sun: "" } }, {}],
  ])("refuses for %s", async (_n, pin, over) => {
    const s = await setup(pin, over);
    await expect(s.gbp.updateInfo({ ref: REF, patch: { hours: test }, consentGrantId: GRANT })).rejects.toThrow(/Nothing was written/);
    expect(s.writes()).toEqual([]);
  });

  it("refuses posts and review replies even with the pin", async () => {
    const s = await setup(PIN);
    await expect(s.gbp.createPost({ ref: REF, body: "Hi", consentGrantId: GRANT })).rejects.toThrow(/posts are not part/);
    await expect(s.gbp.replyToReview({ ref: REF, reviewId: "r1", body: "Hi", consentGrantId: GRANT })).rejects.toThrow(/replies are not part/);
    expect(s.writes()).toEqual([]);
  });

  it("stands aside only when the feature is live for everyone", () => {
    const { real } = google();
    expect(guardTestWrites(real, { live: true })).toBe(real);
    expect(guardTestWrites(real)).not.toBe(real);
  });
});

describe("production today", () => {
  it("has no pin and the feature off", () => {
    expect(GOOGLE_TEST_PIN).toBeNull();
    expect(GBP_ENABLED).toBe(false);
  });

  it("the app's own adapters refuse every write without a request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no test reaches Google"));
    const { gbp } = liveManagerAdapters({ GBP_MANAGER_ACCOUNT_ID: "1234567890", GBP_MANAGER_REFRESH_TOKEN: "x", GOOGLE_OAUTH_CLIENT_ID: "x", GOOGLE_OAUTH_CLIENT_SECRET: "x" });
    await expect(gbp.updateInfo({ ref: REF, patch: { hours: test }, consentGrantId: GRANT })).rejects.toThrow(/no test is pinned/);
    await expect(gbp.createPost({ ref: REF, body: "Hi", consentGrantId: GRANT })).rejects.toThrow(/posts are not part/);
    await expect(gbp.replyToReview({ ref: REF, reviewId: "r1", body: "Hi", consentGrantId: GRANT })).rejects.toThrow(/replies are not part/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("only wiring.ts builds the real adapter", () => {
    const src = join(process.cwd(), "src");
    const users = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith(join("lib", "providers", "gbp")))
      .filter((f) => /httpGbpProvider\(/.test(readFileSync(join(src, f), "utf8")));
    expect(users.map((f) => relative("", f))).toEqual([join("app", "_lib", "gbp", "wiring.ts")]);
  });
});

/** Issue #69: the one reply the guard can allow, against a stub that records every write. */
describe("review reply test pin (#69)", () => {
  const RP = { locationId: REF.locationId, title: TITLE, reviewId: "rev-1", body: "Thank you for the kind words." };
  function stub(over: { title?: string; ownerReply?: string; reviews?: string[] } = {}) {
    const writes: unknown[] = [];
    const gbp = {
      getLocation: async () => ({ title: over.title ?? TITLE }),
      listReviews: async () => ({ reviews: (over.reviews ?? ["rev-1"]).map((id) => ({ id, author: "A", rating: 5, comment: "x", createdAt: new Date(0), ...(over.ownerReply ? { ownerReply: over.ownerReply } : {}) })) }),
      replyToReview: async (a: unknown) => void writes.push(a),
      createPost: async (a: unknown) => (writes.push(a), { name: "p" }),
      updateInfo: async (a: unknown) => void writes.push(a),
    } as unknown as Parameters<typeof guardTestWrites>[0];
    return { gbp, writes };
  }
  const call = (g: ReturnType<typeof guardTestWrites>, over: Partial<{ reviewId: string; body: string; ref: typeof REF }> = {}) =>
    g.replyToReview({ ref: REF, reviewId: "rev-1", body: RP.body, consentGrantId: GRANT, ...over });

  it("with no reply pin, nothing is written, even with every other check passing", async () => {
    const s = stub();
    const g = guardTestWrites(s.gbp, { live: false, replyPin: null });
    await expect(call(g)).rejects.toThrow(/replies are not part/);
    expect(s.writes).toHaveLength(0);
  });
  it("the code ships with no reply pin", () => {
    expect(GOOGLE_REPLY_TEST_PIN).toBeNull();
  });
  it("writes exactly the pinned reply on the pinned review", async () => {
    const s = stub();
    await call(guardTestWrites(s.gbp, { live: false, replyPin: RP }));
    expect(s.writes).toHaveLength(1);
  });
  it.each([
    ["another review", { reviewId: "rev-2" }],
    ["different text", { body: "Thank you for the kind words!" }],
    ["another profile", { ref: { accountId: REF.accountId, locationId: "1" } as unknown as typeof REF }],
  ])("refuses %s", async (_n, over) => {
    const s = stub({ reviews: ["rev-1", "rev-2"] });
    await expect(call(guardTestWrites(s.gbp, { live: false, replyPin: RP }), over)).rejects.toThrow(/Nothing was written/);
    expect(s.writes).toHaveLength(0);
  });
  it.each([
    ["the profile name differs", { title: "Roofing Test" }],
    ["the review already has a reply", { ownerReply: "Hi" }],
    ["the review is gone", { reviews: [] as string[] }],
  ])("refuses when %s", async (_n, over) => {
    const s = stub(over);
    await expect(call(guardTestWrites(s.gbp, { live: false, replyPin: RP }))).rejects.toThrow(/Nothing was written/);
    expect(s.writes).toHaveLength(0);
  });
  it("a reply pin does not open posts or hours writes", async () => {
    const s = stub();
    const g = guardTestWrites(s.gbp, { live: false, replyPin: RP, pin: null });
    await expect(g.createPost({} as never)).rejects.toThrow(/posts are not part/);
    await expect(g.updateInfo({ ref: REF, patch: { hours: before }, consentGrantId: GRANT })).rejects.toThrow(/Nothing was written/);
    expect(s.writes).toHaveLength(0);
  });
});
