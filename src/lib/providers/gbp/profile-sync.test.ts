import { describe, expect, it } from "vitest";
import { planProfileSync } from "./profile-sync";
import type { GbpLocation } from "../types";
import { REF } from "./mock-google";

const location: GbpLocation = {
  ref: REF,
  title: "Woodward Plumbing",
  primaryPhone: "(313) 555-0142",
  hours: { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00" },
};
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00", sat: "9:00-12:00", sun: "closed" };
const facts = { phone: "313-555-0142", hours, serviceArea: ["Detroit"], services: [{ name: "Water heaters" }] };
const ALL = new Set(["phone", "hours", "serviceArea", "services"]);

describe("planProfileSync (issue #64)", () => {
  it("writes only what differs, comparing phone digits and canonical hours", () => {
    const plan = planProfileSync({ facts, confirmed: ALL, location });
    expect(plan.patch).toEqual({ hours: { ...hours } });
    expect(plan.changes).toEqual([
      {
        field: "hours",
        label: "Hours",
        before: "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-17:00, Sat closed, Sun closed",
        after: "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-17:00, Sat 9:00-12:00, Sun closed",
      },
    ]);
  });

  it("never writes a field the owner has not confirmed", () => {
    const plan = planProfileSync({ facts: { ...facts, phone: "313-555-0199" }, confirmed: new Set(), location });
    expect(plan.patch).toEqual({});
    expect(plan.changes).toEqual([]);
    expect(plan.skipped).toEqual(expect.arrayContaining([{ field: "phone", reason: "not_confirmed" }, { field: "hours", reason: "not_confirmed" }]));
  });

  it("never clears a field, and never writes hours it cannot convert exactly", () => {
    const plan = planProfileSync({ facts: { phone: "", hours: { fri: "18:00-2:00" }, serviceArea: [], services: [] }, confirmed: ALL, location });
    expect(plan.patch).toEqual({});
    expect(plan.skipped).toEqual(expect.arrayContaining([{ field: "phone", reason: "no_value" }, { field: "hours", reason: "not_convertible" }]));
  });

  it("writes the website only once published, and names service area and services as needing Google ids", () => {
    const unpublished = planProfileSync({ facts, confirmed: ALL, location });
    expect(unpublished.skipped).toEqual(expect.arrayContaining([
      { field: "websiteUri", reason: "not_published" },
      { field: "serviceArea", reason: "needs_google_ids" },
      { field: "services", reason: "needs_google_ids" },
    ]));
    const published = planProfileSync({ facts, confirmed: ALL, location, publishedSiteUrl: "https://woodward.customerready.app/" });
    expect(published.patch.websiteUri).toBe("https://woodward.customerready.app/");
    expect(published.changes.find((c) => c.field === "websiteUri")).toEqual({ field: "websiteUri", label: "Website", before: "Not set", after: "https://woodward.customerready.app/" });
    const preview = planProfileSync({ facts, confirmed: ALL, location, publishedSiteUrl: "https://woodward.customerready.app/?t=abc" });
    expect(preview.patch.websiteUri).toBeUndefined();
  });
});
