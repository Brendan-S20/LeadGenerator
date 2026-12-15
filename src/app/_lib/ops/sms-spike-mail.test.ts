import { describe, expect, it } from "vitest";
import { renderMail, sendProblemOf, type EmailMessage } from "@/lib/providers/email";
import { recordingNotifier } from "@/app/_lib/sms/notify";
import { withSpikeMail } from "./sms-spike-mail";

const spike = { slug: "example-roofing", resource: "texts" as const, day: "2026-11-09", count: 90, average: 7.25 };
const ENV = { OPS_ALERT_TO: "ops@example.com" };

describe("the usage spike ops alert (issue #12)", () => {
  it("mails ops one valid alert with the slug and numbers", async () => {
    const sent: EmailMessage[] = [];
    const inner = recordingNotifier();
    const notifier = withSpikeMail(inner, () => ({ kind: "transactional", send: async (m) => void sent.push(m) }), ENV);
    await notifier.supportSpike(spike);
    expect(inner.notices).toHaveLength(1);
    const [mail] = sent as [EmailMessage];
    expect(mail.to).toBe("ops@example.com");
    expect(sendProblemOf(mail, ENV)).toBeNull();
    expect(renderMail(mail).text).toContain("example-roofing used 90 texts on 2026-11-09");
  });

  it("never throws when the send fails or no recipient is set", async () => {
    const lines: string[] = [];
    const failing = () => ({
      kind: "transactional" as const,
      send: async () => {
        throw new Error("upstream");
      },
    });
    await withSpikeMail(recordingNotifier(), failing, ENV, (l) => void lines.push(l)).supportSpike(spike);
    await withSpikeMail(recordingNotifier(), failing, {}, (l) => void lines.push(l)).supportSpike(spike);
    expect(lines).toHaveLength(2);
  });
});
