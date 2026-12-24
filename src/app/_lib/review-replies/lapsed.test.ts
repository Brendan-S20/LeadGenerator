import { describe, expect, it } from "vitest";
import { approvalLapsed } from "./store";

const grant = { grantedAt: new Date("2026-12-01T00:00:00Z") };
const row = (approvedAt: string | null, status = "approved") => ({ status, approvedAt }) as Parameters<typeof approvalLapsed>[0];

describe("approvalLapsed fails closed", () => {
  it("lapses a missing, unreadable or not-newer approval time", () => {
    for (const at of [null, "", "not a date", "2026-11-30T00:00:00Z", "2026-12-01T00:00:00Z"]) expect(approvalLapsed(row(at), grant as Parameters<typeof approvalLapsed>[1])).toBe(true);
    expect(approvalLapsed(row("2026-12-01T00:00:01Z"), grant as Parameters<typeof approvalLapsed>[1])).toBe(false);
    expect(approvalLapsed(row(null, "drafted"), grant as Parameters<typeof approvalLapsed>[1])).toBe(false);
  });
});
