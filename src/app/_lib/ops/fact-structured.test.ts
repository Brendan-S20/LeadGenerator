import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { areasText, daysOf, hoursStructurable, hoursText, licensesText, servicesText, structuredFields, structuredFieldsOf, weekDayOf } from "./fact-structured";

/** Issue #170: the structured fact inputs, pure. The handler path is in facts/act/route.test.ts. */

const FACTS = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-000000000001",
  legalName: "Test Co",
  displayName: "Test Co",
  phone: "(616) 555-0100",
  city: "Holland",
  hours: { Mon: "8:00-17:00", tue: "08:00 - 17:00", sun: "Closed", sat: "no-heat calls only" },
});

function form(entries: Array<[string, string]>) {
  const p = new URLSearchParams(entries);
  return { get: (n: string) => p.get(n), getAll: (n: string) => p.getAll(n) };
}

describe("hours", () => {
  it("reads stored days into inputs, keeping what the inputs cannot say", () => {
    const d = daysOf(FACTS.hours);
    expect(d.mon).toEqual({ mode: "open", open: "08:00", close: "17:00", kept: null });
    expect(d.tue.mode).toBe("open");
    expect(d.sun.mode).toBe("closed");
    expect(d.sat).toEqual({ mode: "keep", open: "", close: "", kept: "no-heat calls only" });
    expect(d.wed.mode).toBe("none");
    expect(weekDayOf("Thursday")).toBe("thu");
    expect(hoursStructurable({ holidays: "closed" })).toBe(false);
    expect(hoursStructurable({ mon: "x", Monday: "y" })).toBe(false);
  });

  it("the same days back are no change, byte for byte", () => {
    const same = form([
      ["s_hours_mon_mode", "open"], ["s_hours_mon_open", "08:00"], ["s_hours_mon_close", "17:00"],
      ["s_hours_tue_mode", "open"], ["s_hours_tue_open", "08:00"], ["s_hours_tue_close", "17:00"],
      ["s_hours_sat_mode", "keep"], ["s_hours_sun_mode", "closed"],
    ]);
    expect(hoursText(same, FACTS)).toEqual({ ok: true, text: "Mon: 8:00-17:00\ntue: 08:00 - 17:00\nsun: Closed\nsat: no-heat calls only" });
  });

  it("refuses an open day with no time, a non-time, a close at or before the open, and keep on a day with nothing to keep", () => {
    expect(hoursText(form([["s_hours_wed_mode", "open"], ["s_hours_wed_open", "08:00"]]), FACTS)).toEqual({ ok: false, error: "hours_missing_time" });
    expect(hoursText(form([["s_hours_wed_mode", "open"], ["s_hours_wed_open", "8"], ["s_hours_wed_close", "17:00"]]), FACTS)).toEqual({ ok: false, error: "hours_bad_time" });
    expect(hoursText(form([["s_hours_wed_mode", "open"], ["s_hours_wed_open", "22:00"], ["s_hours_wed_close", "02:00"]]), FACTS)).toEqual({ ok: false, error: "hours_order" });
    expect(hoursText(form([["s_hours_wed_mode", "keep"]]), FACTS)).toEqual({ ok: false, error: "hours_bad_mode" });
  });
});

describe("lists", () => {
  it("service areas: blanks dropped, place names only, a duplicate refused whatever its case or spacing", () => {
    expect(areasText(form([["s_area", "Holland"], ["s_area", ""], ["s_area", "St. Joseph"], ["s_area", "Coeur d'Alene"]]))).toEqual({ ok: true, text: "Holland\nSt. Joseph\nCoeur d'Alene" });
    expect(areasText(form([["s_area", "Holland"], ["s_area", " holland "]]))).toEqual({ ok: false, error: "area_duplicate" });
    expect(areasText(form([["s_area", "Holland; DROP"]]))).toEqual({ ok: false, error: "area_bad" });
  });

  it("services: a name on every row, no colon in a name, no duplicate", () => {
    const ok = form([["s_service_name", "Drains"], ["s_service_desc", "Same day"], ["s_service_name", ""], ["s_service_desc", ""], ["s_service_name", "Heaters"], ["s_service_desc", ""]]);
    expect(servicesText(ok)).toEqual({ ok: true, text: "Drains: Same day\nHeaters" });
    expect(servicesText(form([["s_service_name", "Drains"], ["s_service_desc", ""], ["s_service_name", "drains"], ["s_service_desc", "x"]]))).toEqual({ ok: false, error: "service_duplicate" });
    expect(servicesText(form([["s_service_name", ""], ["s_service_desc", "orphan"]]))).toEqual({ ok: false, error: "service_bad" });
  });

  it("licenses: a kind on every row, license characters in a number, the same number never twice", () => {
    expect(licensesText(form([["s_license_kind", "Plumbing"], ["s_license_number", "MI-8001/234"]]))).toEqual({ ok: true, text: "Plumbing: MI-8001/234" });
    expect(licensesText(form([["s_license_kind", "A"], ["s_license_number", "1"], ["s_license_kind", "B"], ["s_license_number", "1"]]))).toEqual({ ok: false, error: "license_duplicate" });
    expect(licensesText(form([["s_license_kind", "A"], ["s_license_number", ""], ["s_license_kind", "a"], ["s_license_number", ""]]))).toEqual({ ok: false, error: "license_duplicate" });
    expect(licensesText(form([["s_license_kind", "A"], ["s_license_number", "1 OR 1=1;"]]))).toEqual({ ok: false, error: "license_bad" });
  });
});

describe("structuredFields", () => {
  it("converts only the fields the form says it drew, and names the first problem", () => {
    expect(structuredFieldsOf("hours, services,bogus")).toEqual(["hours", "services"]);
    expect(structuredFields(form([["s_fields", "serviceArea"], ["s_area", "Holland"]]), FACTS)).toEqual({ ok: true, submitted: { serviceArea: "Holland" } });
    expect(structuredFields(form([["s_fields", "serviceArea,services"], ["s_area", "A"], ["s_area", "a"]]), FACTS)).toEqual({ ok: false, error: "area_duplicate", field: "serviceArea" });
  });
});
