import { describe, expect, it } from "vitest";
import { readiness, slotsFor } from "./slots";
import { isUsable, newPhotoRequest, nextAsks, requestMessage, requestReadiness } from "./request";
import { PACK_IDS } from "@/lib/industry/packs";

describe("photo slots", () => {
  it.each(PACK_IDS)("%s asks for at least two required photos and no more than eight in total", (id) => {
    const slots = slotsFor(id);
    expect(slots.filter((s) => s.required).length).toBeGreaterThanOrEqual(2);
    // The owner is standing in a driveway. A list of fifteen is a list they close.
    expect(slots.length).toBeLessThanOrEqual(8);
  });

  it.each(PACK_IDS)("%s writes every ask in the owner's words, with coaching", (id) => {
    for (const slot of slotsFor(id)) {
      expect(slot.ask.length).toBeGreaterThan(6);
      expect(slot.coach.length).toBeGreaterThan(10);
      expect(slot.ask.toLowerCase()).not.toContain("image");
      expect(slot.ask.toLowerCase()).not.toContain("asset");
      expect(slot.ask.toLowerCase()).not.toContain("upload");
    }
  });

  it("pairs every before with an after, in both directions", () => {
    for (const id of PACK_IDS) {
      for (const slot of slotsFor(id)) {
        if (!slot.pairsWith) continue;
        const partner = slotsFor(id).find((s) => s.id === slot.pairsWith);
        expect(partner).toBeDefined();
        expect(partner!.pairsWith).toBe(slot.id);
        expect(partner!.required).toBe(slot.required);
      }
    }
  });
});

describe("readiness", () => {
  it("counts a half-finished pair as broken, because half a pair is not proof", () => {
    const r = readiness("trades_replacement", new Set(["job1_before", "job2_before", "job2_after", "crew", "owner"]));
    expect(r.brokenPairs).toEqual([["job1_before", "job1_after"]]);
    expect(r.complete).toBe(false);
  });

  it("is complete only when every required slot is filled and no pair is orphaned", () => {
    const r = readiness(
      "trades_replacement",
      new Set(["job1_before", "job1_after", "job2_before", "job2_after", "crew", "owner"]),
    );
    expect(r.missing).toEqual([]);
    expect(r.brokenPairs).toEqual([]);
    expect(r.complete).toBe(true);
  });
});

describe("the request", () => {
  it("issues an unguessable token that expires", () => {
    const a = newPhotoRequest("t1", "trades_replacement");
    const b = newPhotoRequest("t1", "trades_replacement");
    expect(a.token).not.toEqual(b.token);
    expect(a.token.length).toBeGreaterThanOrEqual(32);
    expect(isUsable(a)).toBe(true);
    expect(isUsable(a, new Date(Date.now() + 31 * 24 * 3600 * 1000))).toBe(false);
  });

  it("asks for the required photos first, a few at a time", () => {
    const req = newPhotoRequest("t1", "trades_replacement");
    const asks = nextAsks(req, 3);
    expect(asks).toHaveLength(3);
    expect(asks.every((s) => s.required)).toBe(true);
  });

  it("stops asking for what has already been sent", () => {
    const req = { ...newPhotoRequest("t1", "auto_marine"), supplied: ["bays", "tech1"] };
    const asks = nextAsks(req, 5).map((s) => s.id);
    expect(asks).not.toContain("bays");
    expect(asks).not.toContain("tech1");
    expect(requestReadiness(req).filled).toBe(2);
  });

  it("writes a message that says how long it takes", () => {
    const msg = requestMessage("Vandenberg Roofing", "https://app.customerready.app/u/abc", 6);
    expect(msg).toContain("Vandenberg Roofing");
    expect(msg).toContain("two minutes");
    expect(msg).toContain("https://app.customerready.app/u/abc");
    expect(msg.length).toBeLessThan(320);
  });
});
