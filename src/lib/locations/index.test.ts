import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import {
  ADD_LOCATION_COPY,
  BusinessLocation,
  canAddLocation,
  canChangeTier,
  canPublishLocationPage,
  EXTRA_LOCATION_ALLOWANCE,
  EXTRA_LOCATION_PRICE_USD,
  extraAllowanceForPeriod,
  extraLocationQuantity,
  implicitLocation,
  locationForTown,
  locationSitemapPaths,
  locationSlug,
  locationsForTenant,
  locationsOfferingService,
  mainLocation,
  napDiffersFromProfile,
  napIssues,
  publishedLocations,
  resolveLocationPath,
} from "./index";

const TENANT = "33333333-3333-4333-8333-333333333333";
const NAME = "Ridgeline Plumbing";

const facts = BusinessFacts.parse({
  tenantId: TENANT,
  legalName: "Ridgeline Plumbing LLC",
  displayName: NAME,
  phone: "(517) 555-0100",
  street: "100 Main St",
  city: "Lansing",
  region: "MI",
  postalCode: "48933",
  serviceArea: ["Lansing", "Okemos"],
  hours: { mon: "8:00-17:00" },
  services: [{ name: "Drain cleaning" }, { name: "Water heaters" }],
});

function loc(over: Partial<BusinessLocation> & Pick<BusinessLocation, "position" | "slug" | "city">): BusinessLocation {
  return BusinessLocation.parse({
    id: `loc-${over.position}-${over.slug}`,
    tenantId: TENANT,
    displayName: NAME,
    serviceAreaOnly: false,
    street: `${over.position}00 Main St`,
    region: "MI",
    phone: `(517) 555-010${over.position}`,
    status: "confirmed",
    confirmedBy: "owner@example.com",
    confirmedAt: "2026-11-01T12:00:00Z",
    ...over,
  });
}

const THREE = [
  loc({ position: 1, slug: "lansing", city: "Lansing", serviceArea: ["Lansing", "Okemos"], services: ["Drain cleaning", "Water heaters"] }),
  loc({ position: 2, slug: "jackson", city: "Jackson", serviceArea: ["Jackson", "Okemos"], services: ["Drain cleaning"] }),
  loc({ position: 3, slug: "flint", city: "Flint", serviceAreaOnly: true, street: undefined, serviceArea: ["Flint", "Burton"], services: ["Water heaters"] }),
];

describe("plan limits (issue #71, Brendan Oct 24)", () => {
  it("Foundation and Growth cannot add a second location, and say it is a Command feature", () => {
    for (const tier of ["foundation", "growth", null, "unknown"]) {
      expect(canAddLocation(tier, 0)).toEqual({ ok: true, extraCharge: false, priceLine: null });
      expect(canAddLocation(tier, 1)).toEqual({ ok: false, reason: "command_only", message: ADD_LOCATION_COPY.commandOnly });
    }
    expect(ADD_LOCATION_COPY.commandOnly).toBe("More than one location is a Command feature.");
  });

  it("Command adds locations 2 and 3 at no charge, shows $150 a month for the 4th and 5th, and blocks a 6th", () => {
    expect(canAddLocation("command", 1)).toEqual({ ok: true, extraCharge: false, priceLine: null });
    expect(canAddLocation("command", 2)).toEqual({ ok: true, extraCharge: false, priceLine: null });
    expect(canAddLocation("command", 3)).toEqual({ ok: true, extraCharge: true, priceLine: "$150 a month" });
    expect(canAddLocation("command", 4)).toEqual({ ok: true, extraCharge: true, priceLine: "$150 a month" });
    const sixth = canAddLocation("command", 5);
    expect(sixth).toEqual({ ok: false, reason: "contact_us", message: ADD_LOCATION_COPY.contactUs });
    expect(EXTRA_LOCATION_PRICE_USD).toBe(150);
  });

  it("the Extra location quantity is the live count over 3 on Command, and 0 elsewhere", () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => extraLocationQuantity("command", n))).toEqual([0, 0, 0, 1, 2, 2]);
    expect(extraLocationQuantity("growth", 1)).toBe(0);
    expect(extraLocationQuantity("foundation", 1)).toBe(0);
  });

  it("a downgrade needs the locations down to 1 first", () => {
    expect(canChangeTier("growth", 1)).toEqual({ ok: true });
    expect(canChangeTier("growth", 3)).toEqual({ ok: false, message: "Remove locations down to 1 before you change plans." });
    expect(canChangeTier("command", 5)).toEqual({ ok: true });
  });
});

describe("the shared allowance across a period", () => {
  const start = new Date("2026-11-01T00:00:00Z");
  const end = new Date("2026-12-01T00:00:00Z");
  const period = { start, end };
  const day = (n: number) => new Date(start.getTime() + n * 86_400_000);

  it("a 4th location on the plan the whole period adds 1 number, 500 minutes and 300 texts", () => {
    expect(extraAllowanceForPeriod([{ from: new Date("2026-10-01T00:00:00Z"), to: null }], period)).toEqual(EXTRA_LOCATION_ALLOWANCE);
  });

  it("added halfway, it adds half the minutes and texts, and its number", () => {
    expect(extraAllowanceForPeriod([{ from: day(15), to: null }], period)).toEqual({ trackingNumbers: 1, callMinutes: 250, texts: 150 });
  });

  it("removed a third of the way in, it keeps the third it earned and releases its number", () => {
    expect(extraAllowanceForPeriod([{ from: day(-5), to: day(10) }], period)).toEqual({ trackingNumbers: 0, callMinutes: 166, texts: 100 });
    // Inside the period, before the removal, the number is still held.
    expect(extraAllowanceForPeriod([{ from: day(-5), to: day(10) }], period, day(5)).trackingNumbers).toBe(1);
  });

  it("the 4th and 5th add up, and an interval outside the period adds nothing", () => {
    const both = [
      { from: day(-3), to: null },
      { from: day(15), to: null },
      { from: day(-60), to: day(-30) },
    ];
    expect(extraAllowanceForPeriod(both, period)).toEqual({ trackingNumbers: 2, callMinutes: 750, texts: 450 });
  });
});

describe("the tenant's set and the backfill rule", () => {
  it("a tenant with no rows has one implicit location from its confirmed facts", () => {
    const [only] = locationsForTenant([], facts);
    expect(only).toMatchObject({ position: 1, slug: "lansing", displayName: NAME, street: "100 Main St", phone: "(517) 555-0100", status: "confirmed" });
    expect(only!.services).toEqual(["Drain cleaning", "Water heaters"]);
  });

  it("facts with no street make a service-area location; facts missing a phone make none", () => {
    expect(implicitLocation({ ...facts, street: undefined })?.serviceAreaOnly).toBe(true);
    expect(implicitLocation({ ...facts, phone: undefined })).toBeNull();
  });

  it("one location renders as today: no location pages, no sitemap entries", () => {
    expect(publishedLocations(locationsForTenant([], facts), NAME)).toEqual([]);
    expect(publishedLocations([THREE[0]!], NAME)).toEqual([]);
    expect(locationSitemapPaths([THREE[0]!], NAME)).toEqual([]);
  });

  it("the main location is position 1 and carries the header phone", () => {
    expect(mainLocation([...THREE].reverse())?.phone).toBe("(517) 555-0101");
  });

  it("slugs come from the city and are unique", () => {
    expect(locationSlug("St. Clair Shores", [])).toBe("st-clair-shores");
    expect(locationSlug("Lansing", ["lansing"])).toBe("lansing-2");
    expect(locationSlug("Lansing", ["lansing", "lansing-2"])).toBe("lansing-3");
  });
});

describe("NAP rules (Google, Chains & brands and Address)", () => {
  it("a clean storefront and a clean service-area location have no issues", () => {
    expect(napIssues(THREE[0]!, NAME)).toEqual([]);
    expect(napIssues(THREE[2]!, NAME)).toEqual([]);
  });

  it("flags a city stuffed into the name, a street on a service-area location, a mailbox and a short phone", () => {
    expect(napIssues({ ...THREE[0]!, displayName: `${NAME} Lansing` }, NAME)).toEqual(["name_differs_from_business"]);
    expect(napIssues({ ...THREE[2]!, street: "9 Elm St" }, NAME)).toEqual(["service_area_with_street"]);
    expect(napIssues({ ...THREE[0]!, street: undefined }, NAME)).toEqual(["storefront_without_street"]);
    expect(napIssues({ ...THREE[0]!, street: "PO Box 12" }, NAME)).toEqual(["mailbox_address"]);
    expect(napIssues({ ...THREE[0]!, street: "4 Main St PMB 210" }, NAME)).toEqual(["mailbox_address"]);
    expect(napIssues({ ...THREE[0]!, phone: "555-0100" }, NAME)).toEqual(["phone_not_ten_digits"]);
    expect(napIssues({ ...THREE[0]!, phone: "+1 517 555 0100" }, NAME)).toEqual([]);
  });

  it("QA flags each field that differs from the connected profile", () => {
    const l = THREE[0]!;
    const same = { name: NAME, street: "100 main st.", city: "LANSING", region: "MI", phone: "517.555.0101" };
    expect(napDiffersFromProfile(l, same)).toEqual([]);
    expect(napDiffersFromProfile(l, { ...same, street: "102 Main St", phone: "5175550199" })).toEqual(["street", "phone"]);
    expect(napDiffersFromProfile(THREE[2]!, { name: NAME, city: "Flint", region: "MI", phone: "(517) 555-0103" })).toEqual([]);
  });

  it("a location page cannot publish until its NAP is confirmed", () => {
    const draft = { ...THREE[1]!, status: "draft" as const, confirmedAt: undefined, confirmedBy: undefined };
    expect(canPublishLocationPage(draft, NAME).publishable).toBe(false);
    expect(canPublishLocationPage(THREE[1]!, NAME)).toEqual({ publishable: true, missing: [] });
    expect(canPublishLocationPage({ ...THREE[1]!, displayName: "Ridgeline Jackson" }, NAME).missing).toEqual(["name_differs_from_business"]);
  });
});

describe("location pages and routes", () => {
  it("a Command tenant with 3 confirmed locations gets 3 pages in the sitemap", () => {
    expect(locationSitemapPaths(THREE, NAME)).toEqual(["/locations/lansing", "/locations/jackson", "/locations/flint"]);
    for (const slug of ["lansing", "jackson", "flint"]) expect(resolveLocationPath(THREE, NAME, `/locations/${slug}`).kind).toBe("page");
  });

  it("a removed location answers 410 and drops from the sitemap; a draft or unknown slug is 404", () => {
    const removed = { ...THREE[2]!, status: "removed" as const, removedBy: "owner@example.com", removedAt: "2026-11-05T00:00:00Z" };
    const set = [THREE[0]!, THREE[1]!, removed];
    expect(resolveLocationPath(set, NAME, "/locations/flint")).toEqual({ kind: "gone" });
    expect(locationSitemapPaths(set, NAME)).toEqual(["/locations/lansing", "/locations/jackson"]);
    const draft = { ...THREE[1]!, status: "draft" as const, confirmedAt: undefined };
    expect(resolveLocationPath([THREE[0]!, draft], NAME, "/locations/jackson")).toEqual({ kind: "not_found" });
    expect(resolveLocationPath(THREE, NAME, "/locations/nowhere")).toEqual({ kind: "not_found" });
    expect(resolveLocationPath(THREE, NAME, "/locations/../etc")).toEqual({ kind: "not_found" });
    expect(resolveLocationPath(THREE, NAME, "/services")).toEqual({ kind: "not_a_location_path" });
  });

  it("a slug reused by a new location serves the new one, not 410", () => {
    const old = { ...THREE[2]!, id: "old", status: "removed" as const, removedBy: "o", removedAt: "2026-11-01T00:00:00Z" };
    const route = resolveLocationPath([THREE[0]!, old, THREE[2]!], NAME, "/locations/flint");
    expect(route.kind === "page" && route.location.id).toBe(THREE[2]!.id);
  });

  it("a town page links to the location in that town, then one whose area lists it", () => {
    expect(locationForTown(THREE, NAME, "Jackson")?.slug).toBe("jackson");
    expect(locationForTown(THREE, NAME, "okemos")?.slug).toBe("lansing");
    expect(locationForTown(THREE, NAME, "Burton")?.slug).toBe("flint");
    expect(locationForTown(THREE, NAME, "Detroit")).toBeUndefined();
  });

  it("a service page lists the locations that offer it", () => {
    expect(locationsOfferingService(THREE, NAME, "water heaters").map((l) => l.slug)).toEqual(["lansing", "flint"]);
  });
});
