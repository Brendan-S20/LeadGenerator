import { describe, expect, it } from "vitest";
import { pendingFieldsFrom, planProfileSync } from "./profile-sync";
import type { GbpLocation } from "../types";
import { REF } from "./mock-google";

const location: GbpLocation = {
  ref: REF,
  title: "Woodward Plumbing",
  primaryPhone: "(313) 555-0142",
  hours: { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00" },
};
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-17:00", sat: "9:00-12:00", sun: "closed" };
const SAT_LINE = "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-17:00, Sat 9:00-12:00, Sun closed";
const GOOGLE_LINE = "Mon 8:00-17:00, Tue 8:00-17:00, Wed 8:00-17:00, Thu 8:00-17:00, Fri 8:00-17:00, Sat closed, Sun closed";
const facts = { phone: "313-555-0142", hours, serviceArea: ["Detroit"], services: [{ name: "Water heaters" }] };
const ALL = new Set(["phone", "hours", "serviceArea", "services"]);

describe("planProfileSync (issue #64)", () => {
  it("writes only what differs on a first sync, comparing phone digits and canonical hours", () => {
    const plan = planProfileSync({ facts, confirmed: ALL, location });
    expect(plan.patch).toEqual({ hours: { ...hours } });
    expect(plan.changes).toEqual([{ field: "hours", label: "Hours", after: SAT_LINE }]);
    expect(plan.skipped).toContainEqual({ field: "phone", reason: "unchanged" });
  });

  it("carries no Google value in a change (compliance finding 5, INV-6)", () => {
    const plan = planProfileSync({ facts: { ...facts, phone: "313-555-0199" }, confirmed: ALL, location });
    expect(JSON.stringify(plan.changes)).not.toContain("555-0142");
    expect(JSON.stringify(plan.changes)).not.toContain(GOOGLE_LINE);
    for (const c of plan.changes) expect(Object.keys(c).sort()).toEqual(["after", "field", "label"]);
  });

  it("never writes a field the owner has not confirmed", () => {
    const plan = planProfileSync({ facts: { ...facts, phone: "313-555-0199" }, confirmed: new Set(), location });
    expect(plan.patch).toEqual({});
    expect(plan.skipped).toEqual(expect.arrayContaining([{ field: "phone", reason: "not_confirmed" }, { field: "hours", reason: "not_confirmed" }]));
  });

  it("never clears a field, and never writes hours it cannot convert exactly", () => {
    const plan = planProfileSync({ facts: { phone: "", hours: { fri: "18:00-2:00" }, serviceArea: [], services: [] }, confirmed: ALL, location });
    expect(plan.patch).toEqual({});
    expect(plan.skipped).toEqual(expect.arrayContaining([{ field: "phone", reason: "no_value" }, { field: "hours", reason: "not_convertible" }]));
  });

  it("skips a field with a pending Google update, and never accepts or discards it (INV-3)", () => {
    const pending = pendingFieldsFrom([{ field: "regularHours" }, { field: "phoneNumbers.primaryPhone" }]);
    expect([...pending].sort()).toEqual(["hours", "phone"]);
    const plan = planProfileSync({ facts: { ...facts, phone: "313-555-0199" }, confirmed: ALL, location, pendingOnGoogle: pending });
    expect(plan.patch).toEqual({});
    expect(plan.skipped).toEqual(expect.arrayContaining([{ field: "hours", reason: "google_update_pending" }, { field: "phone", reason: "google_update_pending" }]));
  });

  it("never reverts a change made on Google: a value that moved since our last write is skipped for a person", () => {
    // We wrote Saturday hours; Google (or the owner, on Google) since closed Saturday.
    const plan = planProfileSync({ facts, confirmed: ALL, location, lastWritten: { hours: SAT_LINE } });
    expect(plan.patch).toEqual({});
    expect(plan.skipped).toContainEqual({ field: "hours", reason: "changed_on_google" });
    // Even when the owner then confirms a new value, we do not overwrite Google's change.
    const changed = planProfileSync({ facts: { ...facts, hours: { ...hours, sat: "10:00-12:00" } }, confirmed: ALL, location, lastWritten: { hours: SAT_LINE } });
    expect(changed.patch).toEqual({});
    expect(changed.skipped).toContainEqual({ field: "hours", reason: "changed_on_google" });
  });

  it("writes only a confirmed value that changed since our last write, never as a reconciliation", () => {
    const after = { ...location, hours: { ...hours } };
    const same = planProfileSync({ facts, confirmed: ALL, location: after, lastWritten: { hours: SAT_LINE } });
    expect(same.patch).toEqual({});
    expect(same.skipped).toContainEqual({ field: "hours", reason: "unchanged" });
    const newer = planProfileSync({ facts: { ...facts, hours: { ...hours, sat: "10:00-12:00" } }, confirmed: ALL, location: after, lastWritten: { hours: SAT_LINE } });
    expect(newer.changes.map((c) => c.field)).toEqual(["hours"]);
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
    expect(published.changes.find((c) => c.field === "websiteUri")).toEqual({ field: "websiteUri", label: "Website", after: "https://woodward.customerready.app/" });
    const preview = planProfileSync({ facts, confirmed: ALL, location, publishedSiteUrl: "https://woodward.customerready.app/?t=abc" });
    expect(preview.patch.websiteUri).toBeUndefined();
  });
});
