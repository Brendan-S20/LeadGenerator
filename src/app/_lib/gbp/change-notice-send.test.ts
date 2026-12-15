import { describe, expect, it } from "vitest";
import { GBP_CHANGE_NOTICE_APPROVED } from "@/lib/providers/email";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { sendProblemOf } from "@/lib/providers/email/validate";
import type { TransactionalEmail } from "@/lib/providers/types";
import { sendChangeNotice, type ChangeNoticeSendDeps } from "./change-notice-send";

const written = { slug: "example-roofing", actionId: "act-1", changes: [{ field: "phone", label: "Phone number", before: "313-555-0100", after: "313-555-0142" }] } as unknown as Parameters<typeof sendChangeNotice>[0];

function setup(over: Partial<ChangeNoticeSendDeps> = {}) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const sender = {
    send: async (m: EmailMessage) => {
      sent.push(m);
    },
  } as unknown as TransactionalEmail;
  const deps: ChangeNoticeSendDeps = {
    sender: () => sender,
    ownerAddress: async () => "owner@example.com",
    businessName: async () => "Example Roofing",
    accountUrl: () => "https://example.com/account",
    now: () => new Date("2026-11-09T15:00:00Z"),
    log: (line) => void logs.push(line),
    ...over,
  };
  return { deps, sent, logs };
}

describe("the profile change notice send (issue #64)", () => {
  it("hands the composed notice to the gated template, new value only", async () => {
    const { deps, sent } = setup();
    expect(await sendChangeNotice(written, deps)).toBe("sent");
    expect(sent[0]).toMatchObject({ to: "owner@example.com", replyTo: supportReplyToOf(), template: "gbp_profile_changed" });
    const text = (sent[0] as { data: { text: string } }).data.text;
    expect(text).toContain("313-555-0142");
    expect(text).not.toContain("313-555-0100");
  });

  it("is refused at send time while the approval gate is off", () => {
    expect(GBP_CHANGE_NOTICE_APPROVED).toBe(false);
    const message: EmailMessage = { to: "owner@example.com", replyTo: supportReplyToOf(), template: "gbp_profile_changed", data: { subject: "s", text: "t" } };
    expect(sendProblemOf(message, {})?.kind).toBe("notice_unapproved");
  });

  it("never throws, and logs no address or business name", async () => {
    const { deps, logs } = setup({
      ownerAddress: async () => {
        throw new Error("owner@example.com");
      },
    });
    expect(await sendChangeNotice(written, deps)).toBe("not_sent");
    expect(logs).toEqual(["[gbp] change notice not sent for example-roofing, action act-1 (error)"]);
  });
});
