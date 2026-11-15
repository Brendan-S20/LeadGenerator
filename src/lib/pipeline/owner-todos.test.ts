import { describe, expect, it } from "vitest";
import { ownerTodosFrom } from "./owner-todos";
import type { Finding } from "./qa";

const data = (field: string, severity: Finding["severity"] = "warning"): Finding => ({
  severity,
  rule: "pack missing-required-data",
  where: `business_facts.${field}`,
  detail: "x",
});

describe("ownerTodosFrom", () => {
  it("reads only preview warnings for missing pack data, once per field, in order", () => {
    const findings: Finding[] = [
      data("priceRanges"),
      { severity: "warning", rule: "pack required-section-waived", where: "/", detail: "x" },
      data("priceRanges"),
      data("licenses", "blocker"),
      { severity: "warning", rule: "copy word-budget", where: "/", detail: "x" },
      data("gallery"),
      data("someNewField"),
    ];
    expect(ownerTodosFrom(findings)).toEqual([
      { field: "priceRanges", ask: "Price ranges for your main jobs" },
      { field: "gallery", ask: "Photos of your own finished jobs, with the town for each" },
      { field: "someNewField", ask: "someNewField" },
    ]);
  });

  it("is empty for a clean run, and for a publish run where the same finding is a blocker", () => {
    expect(ownerTodosFrom([])).toEqual([]);
    expect(ownerTodosFrom([data("priceRanges", "blocker"), data("gallery", "blocker")])).toEqual([]);
  });
});
