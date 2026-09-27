import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import { slotsFor, type SlotKind } from "@/lib/photos/slots";
import { ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import { OWNER_POSITIONS, OwnerPhotoPage, heroFloorProblem, pairFloorProblem, peopleFloorProblem } from "./owner-positions";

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

/**
 * ADR-0019 decision 7's floors. Synthetic dimensions only (U6: no real owner
 * photo in a test). A photo under its position's floor is treated as refused:
 * the position moves on, or draws the plate.
 */
describe("owner photo floors", () => {
  let n = 0;
  const photo = (slot: SlotKind, width: number, height: number): OwnerPhotoRender => {
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    const set = (f: "avif" | "webp") => Object.fromEntries(([640, 1280] as const).map((w) => [w, ownerMediaPath(id, w, f)]));
    return { mediaId: id, slot, variants: { avif: set("avif"), webp: set("webp") }, width, height, alt: `Test Co ${slot}` };
  };
  const page = (pack: keyof typeof OWNER_POSITIONS, photos: OwnerPhotoMap) => new OwnerPhotoPage(OWNER_POSITIONS[pack], photos);

  it("hero: long edge at least 1600, width over height 1.2 to 2.0 inclusive", () => {
    expect(heroFloorProblem({ width: 1600, height: 1000 })).toBeNull();
    expect(heroFloorProblem({ width: 1920, height: 1600 })).toBeNull(); // 1.2 exactly
    expect(heroFloorProblem({ width: 2000, height: 1000 })).toBeNull(); // 2.0 exactly
    expect(heroFloorProblem({ width: 1599, height: 1000 })).toMatch(/long edge/);
    expect(heroFloorProblem({ width: 1900, height: 1600 })).toMatch(/aspect/); // 1.19
    expect(heroFloorProblem({ width: 2010, height: 1000 })).toMatch(/aspect/); // 2.01
    expect(heroFloorProblem({ width: 1200, height: 1800 })).toMatch(/aspect/); // portrait
  });

  it("a hero under the floor draws the plate, and the same photo is still free for the team band", () => {
    const p = page("trades_replacement", { crew: photo("crew", 1400, 900) });
    expect(p.hero()).toBeUndefined();
    expect(p.team("team")?.slot).toBe("crew");
  });

  it("a hero under the floor moves on to the pack's next hero kind, as a refused photo does", () => {
    const p = page("medical_dental", { crew: photo("crew", 1000, 1500), interior: photo("interior", 2400, 1600) });
    expect(p.hero()?.slot).toBe("interior");
    expect(p.team("team")?.slot).toBe("crew");
  });

  it("pair: each half long edge at least 1000, both in the same orientation", () => {
    expect(pairFloorProblem({ width: 1000, height: 750 }, { width: 1333, height: 1000 })).toBeNull();
    expect(pairFloorProblem({ width: 1000, height: 1000 }, { width: 1200, height: 1200 })).toBeNull();
    expect(pairFloorProblem({ width: 999, height: 750 }, { width: 1600, height: 1200 })).toMatch(/before long edge/);
    expect(pairFloorProblem({ width: 1600, height: 1200 }, { width: 999, height: 750 })).toMatch(/after long edge/);
    expect(pairFloorProblem({ width: 1600, height: 1200 }, { width: 1200, height: 1600 })).toMatch(/orientation/);
    expect(pairFloorProblem({ width: 1200, height: 1200 }, { width: 1600, height: 1200 })).toMatch(/orientation/);
  });

  it("a pair where either half fails renders neither", () => {
    const ok = { job_before: photo("job_before", 1600, 1200), job_after: photo("job_after", 1600, 1200) };
    expect(page("trades_replacement", ok).pair()).toBeDefined();
    expect(page("trades_replacement", { ...ok, job_after: photo("job_after", 900, 700) }).pair()).toBeUndefined();
    expect(page("trades_replacement", { ...ok, job_before: photo("job_before", 1200, 1600) }).pair()).toBeUndefined();
  });

  it("people: short edge at least 720, portrait or square", () => {
    expect(peopleFloorProblem({ width: 720, height: 960 })).toBeNull();
    expect(peopleFloorProblem({ width: 800, height: 800 })).toBeNull();
    expect(peopleFloorProblem({ width: 719, height: 960 })).toMatch(/short edge/);
    expect(peopleFloorProblem({ width: 1200, height: 800 })).toMatch(/landscape/);
  });

  it("the team and place positions add no floor past the upload's 720 short edge", () => {
    const p = page("auto_marine", { exterior: photo("exterior", 1080, 720) });
    expect(p.place("contact")?.slot).toBe("exterior");
    const q = page("trades_emergency", { crew: photo("crew", 720, 1080) });
    expect(q.team("team")?.slot).toBe("crew");
  });
});
