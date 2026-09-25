import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import { slotsFor, type SlotKind } from "@/lib/photos/slots";
import { OWNER_POSITIONS } from "./owner-positions";

/**
 * The fixed slot to position map. ADR-0019 decision 7, ADR-0007.
 */
describe("owner photo positions", () => {
  it("covers every pack", () => {
    expect(Object.keys(OWNER_POSITIONS).sort()).toEqual([...PACK_IDS].sort());
  });

  it("fills the hero panel with the photograph its empty plate asks for", () => {
    /* The empty panel names the first pack slot of kind hero, crew, interior or
       exterior (html.ts slotAsk). The hero position must take that kind, or the
       preview asks for one photograph and shows another. */
    for (const id of PACK_IDS) {
      const asked = slotsFor(id).find((s) => (["hero", "crew", "interior", "exterior"] as SlotKind[]).includes(s.kind));
      const hero = OWNER_POSITIONS[id].hero;
      expect(hero[0]).toBe("hero");
      if (asked) expect(hero, id).toContain(asked.kind);
    }
  });

  it("gives person and product no position: a photo is never drawn beside a name it may not be", () => {
    for (const id of PACK_IDS) {
      const p = OWNER_POSITIONS[id];
      const kinds = [...p.hero, ...p.team.kinds, ...p.place.kinds];
      expect(kinds).not.toContain("person");
      expect(kinds).not.toContain("product");
      expect(kinds).not.toContain("job_before");
      expect(kinds).not.toContain("job_after");
    }
  });
});
