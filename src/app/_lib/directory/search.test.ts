import { describe, expect, it } from "vitest";
import { citiesFor, cityName, parseQuery, search } from "./search";
import { factsFor, seededStore } from "./testing";
import { memoryDirectory } from "@/lib/providers/db/directory";

async function listed() {
  const roof = await seededStore({
    "zeta-roofing": factsFor("Zeta Roofing"),
    "alder-roofing": factsFor("alder Roofing", { city: "Ypsilanti", postalCode: "48197", serviceArea: ["Ypsilanti"] }),
  });
  const plumb = await seededStore({ "birch-plumbing": factsFor("Birch Plumbing", { city: "Saline", postalCode: "48176", serviceArea: [] }) }, "plumbing");
  return [...(await roof.candidates()), ...(await plumb.candidates())];
}

describe("directory search (issue #125)", () => {
  it("parses trade, city and ZIP, and drops what it cannot read", () => {
    expect(parseQuery({ trade: "roofing", place: "Ann Arbor, MI" })).toEqual({ trade: "roofing", place: "ann-arbor" });
    expect(parseQuery({ trade: "astrology", place: "48104-1234" })).toEqual({ trade: null, place: "48104" });
    expect(parseQuery({ trade: ["roofing"], place: "   " })).toEqual({ trade: null, place: null });
    expect(parseQuery({ place: "<script>" })).toEqual({ trade: null, place: "script" });
  });

  it("filters by trade, by city (including service area) and by ZIP", async () => {
    const all = await listed();
    expect(search(all, { trade: "plumbing", place: null }).map((p) => p.slug)).toEqual(["birch-plumbing"]);
    expect(search(all, { trade: "roofing", place: "ann-arbor" }).map((p) => p.slug)).toEqual(["zeta-roofing"]);
    expect(search(all, { trade: null, place: "ypsilanti" }).map((p) => p.slug)).toEqual(["alder-roofing", "zeta-roofing"]);
    expect(search(all, { trade: null, place: "48176" }).map((p) => p.slug)).toEqual(["birch-plumbing"]);
    expect(search(all, { trade: "roofing", place: "detroit" })).toEqual([]);
  });

  it("orders alphabetically by name, case-insensitive: no ranking and no paid placement", async () => {
    const all = await listed();
    expect(search(all, { trade: null, place: null }).map((p) => p.name)).toEqual(["alder Roofing", "Birch Plumbing", "Zeta Roofing"]);
  });

  it("lists cities for a trade and names a city slug only when a listed business names it", async () => {
    const all = await listed();
    expect(citiesFor(all, "roofing")).toEqual([
      { slug: "ann-arbor", name: "Ann Arbor" },
      { slug: "ypsilanti", name: "Ypsilanti" },
    ]);
    expect(cityName(all, "saline")).toBe("Saline");
    expect(cityName(all, "atlantis")).toBeNull();
  });

  it("an empty directory searches to nothing", async () => {
    expect(search(await memoryDirectory().candidates(), { trade: "roofing", place: null })).toEqual([]);
  });
});
