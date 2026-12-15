import { describe, expect, it } from "vitest";
import { smsNoticeText } from "./notice-text";
import { recordingNotifier } from "./notify";

describe("texting alert wording (#12)", () => {
  it("spike: tenant, resource, day, count, comparison and the /ops page, from a recorded notice", async () => {
    const notifier = recordingNotifier();
    await notifier.supportSpike({ slug: "kent-plumbing", resource: "call_minutes", day: "2026-11-20", count: 90, average: 33.33 });
    const notice = notifier.notices[0]!;
    if (notice.kind !== "support_spike") throw new Error("expected a spike");
    const out = smsNoticeText(notice);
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
