import { describe, expect, it } from "vitest";
import { unpublishedQueryKind } from "@/lib/seo";

describe("unpublishedQueryKind (issue #487, ranks 51 to 66)", () => {
  it.each([
    "/how-to-fix-a-leaky-roof",
    "/how-long-does-a-roof-last",
    "/best-roofer",
    "/top-plumbers",
    "/1-roofer",
    "/best-roofing-company",
    "/number-1-hvac",
    "/best-local-roofer",
    "/top-rated-plumber",
    "/best-licensed-electrician",
    "/best-local-licensed-roofer",
    "/1-affordable-locksmith",
    "/how-much-does-a-roof-cost",
    "/reviews",
    "/roof-repair-near-me-reviews",
    "/roof-insurance-claim",
    "/es",
    "/espanol",
    "/diy-drain-cleaning",
    "/lockout-kit",
  ])("refuses %s", (path) => {
    expect(unpublishedQueryKind(path)).not.toBeNull();
  });

  it.each([
    "/",
    "/roof-repair",
    "/roof-replacement",
    "/gutters-and-siding",
    "/water-heaters",
    "/ac-repair",
    "/about",
    "/contact",
    "/roof-top-deck-repair",
    "/brake-repair",
    "/1-hour-towing",
    "/top-soil-delivery",
    "/best-practices",
    "/areas/best-town",
    "/1-hour-plumbing",
    "/1-hour-locksmith",
    "/24-hour-locksmith",
    "/top-coat-roofing",
  ])("allows %s", (path) => {
    expect(unpublishedQueryKind(path)).toBeNull();
  });
});
