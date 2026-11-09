import { describe, expect, it } from "vitest";
import { memoryDirectory } from "@/lib/providers/db/directory";
import { optInOwner, ownerDirectoryView, withdrawOwner } from "./owner";
import { allPublic, factsFor, T0 } from "./testing";

const owner = { businessName: "Oak Roofing", vertical: "Roofing contractor" };
const input = (over: Partial<Parameters<typeof optInOwner>[1]> = {}) => ({ trade: "roofing", agreed: true, businessName: "Oak Roofing", by: "owner:acct-1", ...over });

function deps(store = memoryDirectory({ facts: { "oak-roofing": factsFor("Oak Roofing") }, subscription: { "oak-roofing": "active" } })) {
  return { store, live: true, isPublic: allPublic, now: () => T0 };
}

describe("owner opt-in from /account (issue #125)", () => {
  it("while DIRECTORY_LIVE is false the section is hidden and opt-in refuses (the committed default)", async () => {
    const d = deps();
    expect(await ownerDirectoryView("oak-roofing", owner, { store: d.store })).toEqual({ kind: "hidden" });
    expect(await optInOwner("oak-roofing", input(), { store: d.store })).toBe("off");
    expect(d.store.rows.size).toBe(0);
  });

  it("needs the agreement box and a trade from the list", async () => {
    const d = deps();
    expect(await optInOwner("oak-roofing", input({ agreed: false }), d)).toBe("agree");
    expect(await optInOwner("oak-roofing", input({ trade: "astrology" }), d)).toBe("trade_invalid");
    expect(d.store.rows.size).toBe(0);
  });

  it("stores the exact statement shown, who agreed and when, then shows as listed", async () => {
    const d = deps();
    const before = await ownerDirectoryView("oak-roofing", owner, d);
    expect(before).toMatchObject({ kind: "ready", listing: null, selectedTrade: "roofing", status: null });
    expect(await optInOwner("oak-roofing", input(), d)).toBe("listed");
    const row = d.store.rows.get("oak-roofing")!;
    expect(row).toMatchObject({ trade: "roofing", optedInBy: "owner:acct-1", optedInAt: T0.toISOString(), publishedAt: T0.toISOString() });
    expect(row.statement).toBe(before.kind === "ready" ? before.statement : "");
    expect(await ownerDirectoryView("oak-roofing", owner, d)).toMatchObject({ status: { listed: true } });
  });

  it("a trade change on a live opt-in needs no new agreement and keeps the statement", async () => {
    const d = deps();
    await optInOwner("oak-roofing", input(), d);
    const statement = d.store.rows.get("oak-roofing")!.statement;
    expect(await optInOwner("oak-roofing", input({ trade: "siding", agreed: false }), d)).toBe("trade");
    expect(d.store.rows.get("oak-roofing")).toMatchObject({ trade: "siding", statement });
  });

  it("tells the owner why an opted-in listing is not showing", async () => {
    const d = deps();
    await optInOwner("oak-roofing", input(), d);
    (d.store as ReturnType<typeof memoryDirectory>).subscription["oak-roofing"] = "past_due";
    expect(await ownerDirectoryView("oak-roofing", owner, d)).toMatchObject({ status: { listed: false, why: "plan_not_active" } });
  });

  it("withdraws, even with the flag off, and a withdrawn owner must agree again to return", async () => {
    const d = deps();
    await optInOwner("oak-roofing", input(), d);
    expect(await withdrawOwner("oak-roofing", { store: d.store, now: () => new Date(T0.getTime() + 60_000) })).toBe("withdrawn");
    expect(await withdrawOwner("oak-roofing", d)).toBe("failed");
    const later = { ...d, now: () => new Date(T0.getTime() + 120_000) };
    expect(await optInOwner("oak-roofing", input({ agreed: false }), later)).toBe("agree");
    expect(await optInOwner("oak-roofing", input(), later)).toBe("listed");
  });
});
