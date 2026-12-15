import { describe, expect, it, vi } from "vitest";
import {
  LOOKUPS_PER_BUSINESS_PER_DAY as PER,
  LOOKUPS_PER_DAY_OVERALL as ALL,
  memoryLookupCap,
  postgresLookupCap,
  reserveLookup,
  type LookupCapStore,
} from "./lookup-cap";
import { SMS_LINE_LOOKUP_LIVE } from "./flag";
import { twilioLineType } from "@/lib/providers/telephony";

/** Issue #68 / #12: the daily cap on paid carrier lookups. No Twilio, no database. */

const DAY1 = Date.UTC(2026, 11, 15, 12, 0, 0);
const DAY2 = Date.UTC(2026, 11, 16, 0, 0, 0);
const take = (store: LookupCapStore, slug: string, now = DAY1) => reserveLookup(slug, { store: () => store, now: () => now });

describe("lookup cap constants", () => {
  it("are 25 a business and 250 overall, and the flag is still off", () => {
    expect(PER).toBe(25);
    expect(ALL).toBe(250);
    expect(SMS_LINE_LOOKUP_LIVE).toBe(false);
  });
});

describe("per business limit", () => {
  it("allows the 24th and the 25th, refuses the 26th", async () => {
    const s = memoryLookupCap();
    for (let i = 1; i <= 24; i += 1) expect(await take(s, "a")).toBe(true);
    expect(await take(s, "a")).toBe(true); // 25th, at the limit
    expect(await take(s, "a")).toBe(false); // 26th, above it
    expect(await take(s, "a")).toBe(false);
  });

  it("one business at its cap does not block another", async () => {
    const s = memoryLookupCap();
    for (let i = 0; i < PER; i += 1) await take(s, "a");
    expect(await take(s, "a")).toBe(false);
    expect(await take(s, "b")).toBe(true);
  });
});

describe("overall limit", () => {
  it("allows the 250th lookup across businesses, refuses the 251st for everyone", async () => {
    const s = memoryLookupCap();
    for (let i = 0; i < ALL; i += 1) expect(await take(s, `biz-${i % 10}`)).toBe(true);
    expect(await take(s, "biz-0")).toBe(false);
    expect(await take(s, "brand-new")).toBe(false);
  });

  it("a refused per-business attempt does not use an overall slot", async () => {
    const s = memoryLookupCap();
    for (let i = 0; i < PER; i += 1) await take(s, "a");
    for (let i = 0; i < 50; i += 1) await take(s, "a");
    let granted = 0;
    for (let i = 0; i < ALL; i += 1) if (await take(s, `x-${i}`)) granted += 1;
    expect(granted).toBe(ALL - PER);
  });
});

describe("UTC day rollover", () => {
  it("a new UTC day starts both counts again", async () => {
    const s = memoryLookupCap();
    for (let i = 0; i < PER; i += 1) await take(s, "a", DAY1);
    expect(await take(s, "a", DAY1)).toBe(false);
    expect(await take(s, "a", DAY2)).toBe(true);
  });

  it("23:59:59 and 00:00:00 UTC fall on different days", async () => {
    const days: string[] = [];
    const s: LookupCapStore = { reserve: async (_slug, day) => (days.push(day), true) };
    await take(s, "a", Date.UTC(2026, 11, 15, 23, 59, 59));
    await take(s, "a", Date.UTC(2026, 11, 16, 0, 0, 0));
    expect(days).toEqual(["2026-12-15", "2026-12-16"]);
  });
});

describe("fails closed", () => {
  it("a counter that throws, a missing store and an odd answer all refuse", async () => {
    expect(await reserveLookup("a", { store: () => ({ reserve: async () => { throw new Error("db down"); } }) })).toBe(false);
    expect(await reserveLookup("a", { store: () => null })).toBe(false);
    expect(await reserveLookup("a", { store: () => { throw new Error("no store"); } })).toBe(false);
    expect(await reserveLookup("a", { store: () => ({ reserve: async () => "yes" as unknown as boolean }) })).toBe(false);
  });

  it("a bad slug never reaches the store", async () => {
    const reserve = vi.fn(async () => true);
    for (const slug of ["", "*", "x".repeat(101), undefined as unknown as string]) expect(await reserveLookup(slug, { store: () => ({ reserve }) })).toBe(false);
    expect(reserve).not.toHaveBeenCalled();
  });

  it("the postgres store refuses an answer that is not a boolean", async () => {
    const helpers = { exec: async () => ({ data: "t" }), client: { rpc: () => ({}) } } as never;
    await expect(postgresLookupCap(helpers).reserve("a", "2026-12-15", { perBusiness: 25, overall: 250 })).rejects.toThrow();
  });

  it("the postgres store sends only the slug, the day and the limits", async () => {
    const rpc = vi.fn(() => ({}));
    const helpers = { exec: async () => ({ data: true }), client: { rpc } } as never;
    expect(await postgresLookupCap(helpers).reserve("kent-plumbing", "2026-12-15", { perBusiness: 25, overall: 250 })).toBe(true);
    expect(rpc).toHaveBeenCalledWith("sms_lookup_reserve", { p_scope: "kent-plumbing", p_day: "2026-12-15", p_per_scope: 25, p_total: 250 });
  });
});

describe("flag off", () => {
  it("reads no store and no credential", async () => {
    const store = vi.fn(() => memoryLookupCap());
    const env = new Proxy({}, { get: () => { throw new Error("credential read"); } }) as Record<string, string>;
    const fetch = vi.fn();
    const lookup = twilioLineType({ live: false, env, fetch, reserve: (slug) => reserveLookup(slug, { store }) });
    await expect(lookup.lookup("+15175550142" as never, "a")).rejects.toMatchObject({ kind: "disabled" });
    expect(store).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
