import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import { ICON_IDS, iconFor, iconSvg, packIcon, tradeMark } from "./icons";

/**
 * The trade icon set, docs/05 5.4. A closed set, a lookup table per pack, and
 * no path from a model to a pick.
 */
describe("trade icons", () => {
  it("draws every icon in the set as stroke-only, decorative inline SVG with no load", () => {
    for (const id of ICON_IDS) {
      const svg = iconSvg(id);
      expect(svg).toMatch(/^<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"/);
      expect(svg).toMatch(/<path d="M[^"]+"\/><\/svg>$/);
      expect(svg).not.toMatch(/url\(|href|<image|<script|<style|<title/);
    }
  });

  it("gives every pack a mark of its own from the set", () => {
    for (const pack of PACK_IDS) expect(ICON_IDS).toContain(packIcon(pack));
  });

  it("picks by the words of the service, per pack, whole words only", () => {
    expect(iconFor("trades_replacement", "Roof replacement")).toBe("roof");
    expect(iconFor("trades_replacement", "Seamless gutters")).toBe("gutter");
    expect(iconFor("trades_replacement", "Siding")).toBe("siding");
    expect(iconFor("trades_emergency", "Electrical work")).toBe("bolt");
    expect(iconFor("trades_emergency", "Drain cleaning")).toBe("drain");
    expect(iconFor("trades_emergency", "Water damage cleanup")).toBe("drop");
    expect(iconFor("medical_dental", "Teeth cleaning")).toBe("tooth");
    expect(iconFor("professional_b2b", "Estate planning")).toBe("scale");
    expect(iconFor("auto_marine", "Outboard service")).toBe("boat");
    /* Substrings do not match: "proofing" is not a roof, "Lawn" is not law. */
    expect(iconFor("trades_replacement", "Basement proofing")).toBe("hammer");
    expect(iconFor("professional_b2b", "Lawn contracts")).toBe("document");
    /* No match: the pack's own mark. */
    expect(iconFor("showroom_retail", "Gift cards")).toBe("tag");
  });

  it("sets a trade noun, else a confirmed name that fits a sign, else nothing", () => {
    expect(tradeMark("trades_replacement", [{ name: "Roof replacement" }, { name: "Siding" }])).toEqual({ word: "Roofing", icon: "roof" });
    expect(tradeMark("trades_emergency", [{ name: "Electrical work" }])).toEqual({ word: "Electrical", icon: "bolt" });
    expect(tradeMark("medical_dental", [{ name: "Family dentistry" }])).toEqual({ word: "Family dentistry", icon: "tooth" });
    expect(tradeMark("showroom_retail", [{ name: "A very long confirmed service name here" }])).toEqual({ icon: "tag" });
    expect(tradeMark("auto_marine", [])).toEqual({ icon: "car" });
  });
});
