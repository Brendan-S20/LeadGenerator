import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SMS_PICTURE_COUNTING_LIVE } from "./flag";
import { closePeriodOverage, type PeriodCloseDeps } from "./period-close";
import { BUSINESS, CUSTOMER, messageSid, signedSms, smsWorld } from "./testing";
import { handleInboundSms } from "./webhook";

const SLUG = "kent-plumbing";

const inbound = (n: number, extra: Record<string, string>) => signedSms("sms", { MessageSid: messageSid(n), From: CUSTOMER, To: BUSINESS, Body: "", NumSegments: "1", ...extra });

describe("the picture message switch", () => {
  it("is off", () => {
    expect(SMS_PICTURE_COUNTING_LIVE).toBe(false);
  });

  it("off, the inbound webhook records no media", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound(1, { NumMedia: "2" }), w.deps);
    expect(w.sms.messageRows.find((m) => m.direction === "inbound")?.mediaCount).toBe(0);
  });
});

describe("inbound NumMedia, switch on", () => {
  it.each([
    ["2", 2],
    ["10", 10],
    ["0", 0],
    ["11", 0],
    ["-1", 0],
    ["1.5", 0],
    ["abc", 0],
    ["", 0],
  ])("NumMedia %j is recorded as %i, and the text is kept", async (raw, expected) => {
    const w = await smsWorld();
    await handleInboundSms(inbound(1, { NumMedia: raw }), { ...w.deps, countPictures: true });
    expect(w.sms.messageRows.find((m) => m.direction === "inbound")?.mediaCount).toBe(expected);
  });
});

describe("the period close and picture messages", () => {
  const SUB = { state: "active" as const, tier: "command" as const, billingAnchorDay: 1, startedAt: "2026-10-01T12:00:00Z" };

  async function close(countPictures?: boolean) {
    const w = await smsWorld();
    let seq = 0;
    const message = async (at: string, direction: "inbound" | "outbound", segments: number, mediaCount: number) => {
      seq += 1;
      await w.sms.recordMessage(SLUG, { direction, kind: direction === "inbound" ? "inbound" : "reply", counterpart: CUSTOMER, businessNumber: w.number.e164, body: "x", segments, mediaCount, providerSid: messageSid(seq), at: new Date(at) });
    };
    await message("2026-11-05T15:00:00Z", "inbound", 1004, 0);
    await message("2026-11-06T15:00:00Z", "inbound", 1, 3);
    await message("2026-11-07T15:00:00Z", "outbound", 2, 1);
    // Outside the closed period.
    await message("2026-12-01T15:00:00Z", "inbound", 1, 1);
    const deps: PeriodCloseDeps = {
      sms: w.sms,
      calls: w.calls,
      live: true,
      planChanges: async () => [{ at: SUB.startedAt, tier: "command" }],
      extraLocations: async () => [],
      now: () => new Date("2026-12-03T12:00:00Z"),
      ...(countPictures === undefined ? {} : { countPictures }),
    };
    const out = await closePeriodOverage(SLUG, SUB, deps);
    return out.kind === "recorded" ? out.lines.map((l) => [l.lineItem, l.units, l.amountCents]) : out.reason;
  }

  it("bills each message with media at 6 cents, once however many files, and not also as a text", async () => {
    expect(await close(true)).toEqual([
      ["Text messaging", 4, 12],
      ["Picture messages", 2, 12],
    ]);
  });

  it("off, every message counts by its parts and there is no picture line", async () => {
    expect(await close()).toEqual([["Text messaging", 7, 21]]);
  });
});

describe("0079_sms_message_media_count.sql", () => {
  const DIR = join(process.cwd(), "supabase/migrations");
  const SQL = readFileSync(join(DIR, "0079_sms_message_media_count.sql"), "utf8");
  const code = SQL.split("\n").filter((l) => !l.startsWith("--")).join("\n");

  it("is the only 0079, is marked NOT APPLIED, says how to undo it, and has no transaction statements", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0079_"))).toEqual(["0079_sms_message_media_count.sql"]);
    expect(SQL).toContain("-- NOT APPLIED.");
    expect(SQL).toContain("--   alter table sms_messages drop column media_count;");
    expect(code).not.toMatch(/^\s*(begin\s*;|commit\b)|concurrently/im);
  });

  it("adds one column with a constant default and a range check, and rewrites nothing", () => {
    expect(code).toContain("add column media_count smallint not null default 0");
    expect(code).toContain("check (media_count between 0 and 10)");
    expect(code).not.toMatch(/\b(update|delete|grant)\b/i);
  });
});
