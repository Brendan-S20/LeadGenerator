import { describe, expect, it } from "vitest";
import { DbError } from "./errors";
import { memoryDirectory, nextOptIn } from "./directory";

const T0 = new Date("2026-11-09T12:00:00Z");
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const opt = (at: Date, trade = "roofing", publicNow = false) => ({ trade, statement: "I agree.", by: "owner:acct-1", at, publicNow });

describe("memoryDirectory opt-in and withdrawal (0048's rules in code)", () => {
  it("opts in, changes the trade while opted in, and keeps the original agreement", async () => {
    const store = memoryDirectory();
    const first = await store.optIn("a-roofing", opt(T0));
    expect(first).toMatchObject({ trade: "roofing", withdrawnAt: null, optedInAt: T0.toISOString(), publishedAt: null });
    const changed = await store.optIn("a-roofing", { ...opt(later(5), "siding"), statement: "different" });
    expect(changed).toMatchObject({ trade: "siding", statement: "I agree.", optedInAt: T0.toISOString() });
  });

  it("withdraws, refuses a second withdrawal, and opts in again with a new agreement", async () => {
    const store = memoryDirectory();
    await store.optIn("a-roofing", opt(T0));
    const out = await store.withdraw("a-roofing", { at: later(10) });
    expect(out.withdrawnAt).toBe(later(10).toISOString());
    await expect(store.withdraw("a-roofing", { at: later(11) })).rejects.toMatchObject({ kind: "not_found" });
    const again = await store.optIn("a-roofing", opt(later(20)));
    expect(again).toMatchObject({ withdrawnAt: null, optedInAt: later(20).toISOString() });
  });

  it("an opt-in dated at or before the withdrawal is a conflict", async () => {
    const current = { slug: "s", trade: "roofing", statement: "x", optedInBy: "o", optedInAt: T0.toISOString(), withdrawnAt: later(10).toISOString(), publishedAt: null };
    expect(() => nextOptIn("op", "s", current, opt(later(10)))).toThrow(DbError);
  });

  it("published_at is set the first time the site is public at opt-in and never cleared", async () => {
    const store = memoryDirectory();
    await store.optIn("a-roofing", opt(T0, "roofing", true));
    await store.withdraw("a-roofing", { at: later(1) });
    const again = await store.optIn("a-roofing", opt(later(2), "roofing", false));
    expect(again.publishedAt).toBe(T0.toISOString());
  });

  it("refuses a malformed trade, an empty statement, and an invalid time", async () => {
    const store = memoryDirectory();
    await expect(store.optIn("x", opt(T0, "Roofing!"))).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(store.optIn("x", { ...opt(T0), statement: "  " })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(store.optIn("x", opt(new Date("nope")))).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("candidates are the opted-in rows only", async () => {
    const store = memoryDirectory();
    await store.optIn("a", opt(T0));
    await store.optIn("b", opt(T0));
    await store.withdraw("b", { at: later(1) });
    expect((await store.candidates()).map((c) => c.listing.slug)).toEqual(["a"]);
    expect(await store.candidate("b")).toBeNull();
  });
});
