import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { vandenbergFacts } from "@/app/_lib/publish/testing";
import { CLOSING_MARGIN_MIN, knownZone, openNowLine, openUntil, serveWithOpenNow } from "./open-now";

/** Issue #487: "open now" on an auto repair town page, only when the hours and the zone are real. */

const HOURS = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00", sat: "9:00-13:00", sun: "closed" };
const shop = (patch: Partial<BusinessFacts> = {}) => BusinessFacts.parse({ ...vandenbergFacts(), region: "MI", postalCode: "48236", hours: HOURS, ...patch });
// 2026-12-21 is a Monday. In December Detroit is UTC-5.
const at = (hhmm: string, day = "2026-12-21") => new Date(`${day}T${hhmm}:00-05:00`);

describe("the business's own time zone", () => {
  it("is known for a one-zone state and for Michigan outside the Upper Peninsula", () => {
    expect(knownZone({ region: "OH" })).toBe("America/New_York");
    expect(knownZone({ region: "Michigan", postalCode: "48236" })).toBe("America/Detroit");
  });
  it("is unknown, never assumed, for no state, a split state, or an Upper Peninsula or missing Michigan zip", () => {
    expect(knownZone({})).toBeNull();
    expect(knownZone({ region: "Springfield" })).toBeNull();
    expect(knownZone({ region: "TX" })).toBeNull();
    expect(knownZone({ region: "MI" })).toBeNull();
    expect(knownZone({ region: "MI", postalCode: "49855" })).toBeNull();
  });
});

describe("open until", () => {
  it("names the close time while open, read in the business's zone", () => {
    expect(openUntil(shop(), at("10:30"))).toBe("5 pm");
    expect(openUntil(shop({ hours: { ...HOURS, sat: "9:00-13:30" } }), at("10:00", "2026-12-26"))).toBe("1:30 pm");
    // 08:30 in Detroit is 07:30 in Chicago, before the shop opens there.
    expect(openUntil(shop({ region: "IL", postalCode: undefined }), at("08:30"))).toBeNull();
    expect(openUntil(shop({ region: "IL", postalCode: undefined }), at("09:30"))).toBe("5 pm");
  });
  it("shows nothing before opening, at close, or inside the closing margin", () => {
    expect(openUntil(shop(), at("07:59"))).toBeNull();
    expect(openUntil(shop(), at("17:00"))).toBeNull();
    expect(openUntil(shop(), at(`16:${60 - CLOSING_MARGIN_MIN + 1}`))).toBeNull();
    expect(openUntil(shop(), at(`16:${60 - CLOSING_MARGIN_MIN}`))).toBe("5 pm");
  });
  it("shows nothing for a closed day, by appointment, a half-readable day, an overnight shift or no hours", () => {
    expect(openUntil(shop(), at("10:00", "2026-12-27"))).toBeNull();
    expect(openUntil(shop({ hours: { ...HOURS, mon: "by appointment" } }), at("10:00"))).toBeNull();
    expect(openUntil(shop({ hours: { ...HOURS, mon: "8:00-12:00, 1:00-5:00" } }), at("10:00"))).toBeNull();
    expect(openUntil(shop({ hours: { ...HOURS, mon: "22:00-02:00" } }), at("23:00"))).toBeNull();
    expect(openUntil(shop({ hours: undefined }), at("10:00"))).toBeNull();
    expect(openUntil(shop({ hours: { tue: "8:00-17:00" } }), at("10:00"))).toBeNull();
  });
  it("shows nothing when the zone is not known", () => {
    expect(openUntil(shop({ region: undefined }), at("10:30"))).toBeNull();
    expect(openUntil(shop({ postalCode: undefined }), at("10:30"))).toBeNull();
  });
});

describe("serving the line", () => {
  const page = "<main><h2>Auto repair near me? Pat's Auto serves Harper Woods.</h2><p>Pat's Auto is an auto repair shop in Harper Woods. Call us to set up a visit.</p></main>";
  const read = async () => shop();
  it("adds the line to the near-me paragraph of a town page, and only there", async () => {
    const out = await serveWithOpenNow(page, "x", "/areas/harper-woods", at("10:30"), read);
    expect(out).toContain(`Call us to set up a visit. ${openNowLine("5 pm")}</p>`);
    expect(await serveWithOpenNow(page, "x", "/contact", at("10:30"), read)).toBe(page);
  });
  it("leaves the page as it was when closed, for a sample, for another trade, or when the read fails", async () => {
    expect(await serveWithOpenNow(page, "x", "/areas/harper-woods", at("20:00"), read)).toBe(page);
    expect(await serveWithOpenNow(page, "x", "/areas/harper-woods", at("10:30"), async () => shop({ sample: true }))).toBe(page);
    expect(await serveWithOpenNow(page, "x", "/areas/harper-woods", at("10:30"), async () => null)).toBe(page);
    expect(await serveWithOpenNow(page, "x", "/areas/harper-woods", at("10:30"), async () => { throw new Error("db"); })).toBe(page);
    const roofer = page.replace("an auto repair shop", "a roofing company");
    expect(await serveWithOpenNow(roofer, "x", "/areas/harper-woods", at("10:30"), read)).toBe(roofer);
  });
  it("is plain words: no 24/7, no dash", () => {
    expect(openNowLine("5 pm")).toBe("Open now until 5 pm.");
  });
});
