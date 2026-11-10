import { describe, expect, it } from "vitest";
import type { CallRow } from "@/lib/providers/db/call-tracking";
import { callLogCsv, displayDuration, displayPhone, filterCalls, filterQuery, parseCallFilter } from "./log";

const row = (over: Partial<CallRow>): CallRow => ({
  id: "x",
  slug: "alpha",
  trackingNumberId: "n",
  providerCallSid: "CA" + "0".repeat(32),
  source: "site",
  caller: "+12485550111",
  startedAt: "2026-11-10T15:00:00.000Z",
  durationSeconds: 95,
  dialStatus: "completed",
  answeredBy: "human",
  status: "answered",
  recorded: false,
  ...over,
});

const TZ = "America/Detroit";

describe("call log filters", () => {
  it("parses days and a source, ignoring anything malformed", () => {
    expect(parseCallFilter({ from: "2026-11-01", to: "2026-11-30", source: "gbp" })).toEqual({ from: "2026-11-01", to: "2026-11-30", source: "gbp" });
    expect(parseCallFilter({ from: "2026-02-30", to: "yesterday", source: "radio" })).toEqual({ from: null, to: null, source: null });
  });

  it("filters by day in the business's zone, both ends inclusive, and by source", () => {
    // 03:30 UTC on the 11th is the evening of the 10th in Detroit.
    const late = row({ startedAt: "2026-11-11T03:30:00.000Z" });
    const gbp = row({ source: "gbp", startedAt: "2026-11-12T15:00:00.000Z" });
    const rows = [late, gbp];
    expect(filterCalls(rows, { from: "2026-11-10", to: "2026-11-10", source: null }, TZ)).toEqual([late]);
    expect(filterCalls(rows, { from: null, to: null, source: "gbp" }, TZ)).toEqual([gbp]);
    expect(filterCalls(rows, { from: "2026-11-11", to: null, source: null }, TZ)).toEqual([gbp]);
  });

  it("builds the CSV link's query", () => {
    expect(filterQuery({ from: "2026-11-01", to: null, source: "site" })).toBe("?from=2026-11-01&source=site");
    expect(filterQuery({ from: null, to: null, source: null })).toBe("");
  });
});

describe("callLogCsv", () => {
  it("has time, duration, caller, status and source for every call", () => {
    const csv = callLogCsv([row({}), row({ caller: null, status: "missed", durationSeconds: 0, source: "gbp" })], TZ);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe('"Time","Duration (seconds)","Caller","Status","Source"');
    expect(lines[1]).toBe('"2026-11-10 10:00:00 America/Detroit","95","+12485550111","Answered","Website"');
    expect(lines[2]).toBe('"2026-11-10 10:00:00 America/Detroit","0","","Missed","Google Business Profile"');
  });

  it("never lets a cell start a formula", () => {
    // A caller is E.164 or null by the store's rule; the guard covers any text cell.
    const csv = callLogCsv([row({ caller: "=HYPERLINK(1)" as never })], TZ);
    expect(csv).toContain(`"'=HYPERLINK(1)"`);
  });
});

describe("display", () => {
  it("formats a number and a duration", () => {
    expect(displayPhone("+16165550100")).toBe("(616) 555-0100");
    expect(displayPhone(null)).toBe("Number withheld");
    expect(displayDuration(125)).toBe("2:05");
    expect(displayDuration(null)).toBe("");
  });
});
