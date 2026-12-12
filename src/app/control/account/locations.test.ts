import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerLocationsView } from "@/app/_lib/locations/owner";
import { LocationsSection } from "./locations";

/** Issue #71: the /account section, rendered with made-up values. Flag off: the page passes null. */

const noop = async () => {};
const html = (view: OwnerLocationsView | null) => renderToStaticMarkup(createElement(LocationsSection, { view, saveSecondAction: noop, saveMainProfileAction: noop }));

const TWO: OwnerLocationsView = {
  kind: "command",
  canAddSecond: true,
  defaultRegion: "MI",
  businessName: "Ridgeline Plumbing",
  locations: [
    { position: 1, displayName: "Ridgeline Plumbing", city: "Lansing", region: "MI", phone: "(517) 555-0100", gbpLocationId: "locations/1111111111" },
    { position: 2, displayName: "Ridgeline Plumbing", city: "Jackson", region: "MI", phone: "(517) 555-0200", gbpLocationId: "locations/2222222222" },
  ],
};

describe("LocationsSection", () => {
  it("renders nothing when hidden or unread (LOCATIONS_LIVE false)", () => {
    expect(html(null)).toBe("");
    expect(html({ kind: "hidden" })).toBe("");
  });

  it("Command shows both locations with their own phone and profile, and no street", () => {
    const out = html(TWO);
    expect(out).toContain("Location 1: Ridgeline Plumbing, Lansing, MI");
    expect(out).toContain("Location 2: Ridgeline Plumbing, Jackson, MI");
    expect(out).toContain("(517) 555-0200");
    expect(out).toContain("locations/2222222222");
    expect(out).not.toMatch(/street|Main St/i);
    expect(out).not.toContain("$150");
  });

  it("Foundation and Growth get the Command line and no form", () => {
    const out = html({ kind: "single", line: "More than one location is a Command feature." });
    expect(out).toContain("More than one location is a Command feature.");
    expect(out).not.toContain("<form");
    // #612: the section's aria-labelledby must name a heading that exists.
    expect(out).toContain('aria-labelledby="locations-title"');
    expect(out).toContain('<h2 class="np-h2" id="locations-title">Your locations</h2>');
  });
});
