import { describe, expect, it } from "vitest";
import { BusinessFacts, type SitePage } from "@/lib/schemas/site";
import { collectImageSlots, placePhrase } from "./dress";

/** The photo prompt names where the business is, from its own facts, never a default state (issue #35 row 17). */

describe("placePhrase", () => {
  it("names the city and the state", () => {
    expect(placePhrase({ city: "Tulsa", region: "OK" })).toBe("in Tulsa, Oklahoma");
    expect(placePhrase({ city: "Tulsa", region: "oklahoma" })).toBe("in Tulsa, Oklahoma");
  });

  it("names only what the facts hold", () => {
    expect(placePhrase({ city: "Tulsa", region: undefined })).toBe("in Tulsa");
    expect(placePhrase({ city: undefined, region: "OK" })).toBe("in Oklahoma");
    expect(placePhrase({ city: undefined, region: undefined })).toBe("in their town");
    expect(placePhrase({ city: "  ", region: "" })).toBe("in their town");
  });
});

describe("collectImageSlots", () => {
  const page = { path: "/", title: "Home", sections: [{ kind: "hero", heading: "Roofing", imageSlot: "hero" }] } as unknown as SitePage;
  const base = {
    tenantId: "00000000-0000-0000-0000-000000000002",
    legalName: "Red Dirt Roofing LLC",
    displayName: "Red Dirt Roofing",
    services: [{ name: "Roof replacement" }],
  };

  it("prompts with the business's own city and state", () => {
    const [slot] = collectImageSlots([page], BusinessFacts.parse({ ...base, city: "Tulsa", region: "OK" }));
    expect(slot?.prompt).toBe("Photograph for a Roof replacement business in Tulsa, Oklahoma, section: hero");
  });

  it("never says Michigan when the facts do not", () => {
    const [slot] = collectImageSlots([page], BusinessFacts.parse(base));
    expect(slot?.prompt).toBe("Photograph for a Roof replacement business in their town, section: hero");
    expect(slot?.prompt).not.toMatch(/Michigan/);
  });
});
