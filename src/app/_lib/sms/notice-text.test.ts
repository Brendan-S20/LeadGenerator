import { describe, expect, it } from "vitest";
import { smsNoticeText } from "./notice-text";
import { recordingNotifier } from "./notify";

describe("texting alert wording (#12)", () => {
  it("new inbound text: no message body, caller number or time", () => {
    const out = smsNoticeText({ kind: "owner_inbound", slug: "kent-plumbing", at: "2026-11-20T15:00:00.000Z" });
    expect(out.subject).toBe("You have a new text");
    expect(`${out.subject} ${out.text}`).not.toMatch(/\d/);
  });

  it("80% notice: the used and included counts for texts and for minutes, with no price or invoice claim", () => {
    const texts = smsNoticeText({ kind: "owner_usage", slug: "t", resource: "texts", used: 800, included: 1000 });
    expect(texts).toEqual({
      subject: "You have used 800 of your 1,000 included texts this billing period",
      text: "You have used 800 of your 1,000 included texts this billing period. Nothing stops working.",
    });
    const minutes = smsNoticeText({ kind: "owner_usage", slug: "t", resource: "call_minutes", used: 1200, included: 1500 });
    expect(minutes.text).toContain("1,200 of your 1,500 included call minutes");
    expect(`${texts.text} ${minutes.text}`).not.toMatch(/\$|bill(ed)? |invoice|charge/i);
  });

  it("spike: tenant, resource, day, count, comparison and the /ops page, from a recorded notice", async () => {
    const notifier = recordingNotifier();
    await notifier.supportSpike({ slug: "kent-plumbing", resource: "call_minutes", day: "2026-11-20", count: 90, average: 33.33 });
    const out = smsNoticeText(notifier.notices[0]!);
    expect(out.subject).toBe("Usage spike: kent-plumbing, call minutes, 2026-11-20");
    expect(out.text.split("\n")).toEqual([
      "Tenant: kent-plumbing",
      "Resource: call minutes",
      "Day: 2026-11-20",
      "Count that day: 90",
      "Compared with: 33.33 a day (recent daily average, or the plan's daily share for a new tenant)",
      "",
      "Nothing was stopped or slowed.",
      "Details: /ops/prospects/kent-plumbing",
    ]);
  });
});
