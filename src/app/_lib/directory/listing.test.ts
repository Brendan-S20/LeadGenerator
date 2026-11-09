import { describe, expect, it } from "vitest";
import { listedCandidate, listedCandidates, listingVerdict } from "./listing";
import { allPublic, factsFor, seededStore, T0 } from "./testing";
import type { DirectoryStore } from "@/lib/providers/db/directory";

const later = (m: number) => new Date(T0.getTime() + m * 60_000);

describe("who the directory lists (issue #125)", () => {
  it("lists an opted-in tenant with an active plan, a public site and confirmed facts", async () => {
    const store = await seededStore({ "oak-roofing": factsFor("Oak Roofing") });
    expect((await listedCandidates({ store, isPublic: allPublic })).map((c) => c.listing.slug)).toEqual(["oak-roofing"]);
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).not.toBeNull();
  });

  it("has no tier allowlist: any plan tier lists, the rule never reads a tier", async () => {
    const store = await seededStore({ a: factsFor("A") });
    const candidate = (await store.candidate("a"))!;
    expect(Object.keys(candidate)).not.toContain("tier");
    expect(listingVerdict(candidate, true)).toEqual({ listed: true });
  });

  it.each(["past_due", "canceled", "claimed", "none", null])("hides plan state %s from search and the profile", async (state) => {
    const store = await seededStore({ "oak-roofing": factsFor("Oak Roofing") });
    store.subscription["oak-roofing"] = state;
    expect(await listedCandidates({ store, isPublic: allPublic })).toEqual([]);
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).toBeNull();
    expect(listingVerdict((await store.candidate("oak-roofing"))!, true)).toEqual({ listed: false, why: "plan_not_active" });
  });

  it("a plan that returns to active is listed again with no new opt-in", async () => {
    const store = await seededStore({ "oak-roofing": factsFor("Oak Roofing") });
    const before = await store.listingFor("oak-roofing");
    store.subscription["oak-roofing"] = "past_due";
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).toBeNull();
    store.subscription["oak-roofing"] = "active";
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).not.toBeNull();
    expect(await store.listingFor("oak-roofing")).toEqual(before);
  });

  it("an opt-out removes the profile and the search result on the very next read", async () => {
    const store = await seededStore({ "oak-roofing": factsFor("Oak Roofing"), "elm-roofing": factsFor("Elm Roofing") });
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).not.toBeNull();
    await store.withdraw("oak-roofing", { at: later(1) });
    expect(await listedCandidate("oak-roofing", { store, isPublic: allPublic })).toBeNull();
    expect((await listedCandidates({ store, isPublic: allPublic })).map((c) => c.listing.slug)).toEqual(["elm-roofing"]);
  });

  it("hides a tenant whose site is not public, and one with no confirmed facts", async () => {
    const store = await seededStore({ a: factsFor("A") });
    expect(await listedCandidates({ store, isPublic: async () => false })).toEqual([]);
    const bare = await seededStore({ b: factsFor("B") });
    const noFacts = { ...(await bare.candidate("b"))!, facts: null };
    expect(listingVerdict(noFacts, true)).toEqual({ listed: false, why: "no_facts" });
  });

  it("a never-opted-in tenant is not listed", async () => {
    const store = await seededStore({});
    expect(await listedCandidate("ghost", { store, isPublic: allPublic })).toBeNull();
  });

  it("fails closed when the store or the public lookup throws", async () => {
    const broken: DirectoryStore = {
      listingFor: async () => null,
      optIn: async () => {
        throw new Error("x");
      },
      withdraw: async () => {
        throw new Error("x");
      },
      candidates: async () => {
        throw new Error("db down");
      },
      candidate: async () => {
        throw new Error("db down");
      },
    };
    expect(await listedCandidates({ store: broken, isPublic: allPublic })).toEqual([]);
    expect(await listedCandidate("a", { store: broken, isPublic: allPublic })).toBeNull();
    const store = await seededStore({ a: factsFor("A") });
    const throwing = async () => {
      throw new Error("timeout");
    };
    expect(await listedCandidates({ store, isPublic: throwing })).toEqual([]);
  });
});
