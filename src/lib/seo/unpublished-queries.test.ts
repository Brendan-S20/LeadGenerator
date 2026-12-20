import { describe, expect, it } from "vitest";
import { unpublishedQueryKind } from "@/lib/seo";

describe("unpublishedQueryKind (issue #487, ranks 51 to 66)", () => {
  it.each([
    "/how-to-fix-a-leaky-roof",
    "/how-long-does-a-roof-last",
    "/best-roofer",
    "/top-plumbers",
    "/1-roofer",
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
  ])("allows %s", (path) => {
    expect(unpublishedQueryKind(path)).toBeNull();
  });
});
