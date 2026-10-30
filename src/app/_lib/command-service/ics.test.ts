import { describe, expect, it } from "vitest";
import { buildCallIcs, callUid } from "./ics";
import { zonedLocalToUtc } from "@/app/_lib/ops/command-service-write";

describe("the quarterly call calendar file", () => {
  const base = {
    uid: callUid("alpha-roofing", new Date("2026-11-04T15:00:00Z")),
    method: "REQUEST" as const,
    sequence: 1793631600,
    startsAt: new Date("2026-11-04T15:00:00Z"),
    minutes: 45,
    summary: "CustomerReady quarterly call: Alpha Roofing, Inc.; Grosse Pointe",
    description: "Line one\nLine two",
    organizer: "support@example.com",
    attendees: ["owner@alpha.example"],
    stamp: new Date("2026-11-02T15:00:00Z"),
  };

  it("is one VEVENT in UTC with CRLF lines, escaped text and the quarter's UID", () => {
    const ics = buildCallIcs(base);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("\r\nMETHOD:REQUEST\r\n");
    expect(ics).toContain("UID:quarterly-call-alpha-roofing-2026q4@customerready.app");
    expect(ics).toContain("DTSTART:20261104T150000Z\r\nDTEND:20261104T154500Z");
    expect(ics).toContain("SUMMARY:CustomerReady quarterly call: Alpha Roofing\\, Inc.\\; Grosse Pointe");
    expect(ics).toContain("DESCRIPTION:Line one\\nLine two");
    expect(ics.split("\r\n").every((line) => Buffer.byteLength(line, "utf8") <= 75)).toBe(true);
    expect(buildCallIcs({ ...base, method: "CANCEL" })).toContain("STATUS:CANCELLED");
  });

  it("folds a long line at 75 octets without splitting a character", () => {
    const ics = buildCallIcs({ ...base, description: "é".repeat(100) });
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`DESCRIPTION:${"é".repeat(100)}`);
  });
});

describe("ops call times", () => {
  it("reads a local Eastern time as UTC across daylight time", () => {
    expect(zonedLocalToUtc("2026-11-04T10:00")!.toISOString()).toBe("2026-11-04T15:00:00.000Z");
    expect(zonedLocalToUtc("2026-07-01T10:00")!.toISOString()).toBe("2026-07-01T14:00:00.000Z");
    expect(zonedLocalToUtc("2026-07-01 10:00")).toBeNull();
  });
});
