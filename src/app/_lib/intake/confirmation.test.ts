import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { filesMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { buildStartReceivedEmail, sendProblemOf, type EmailMessage } from "@/lib/providers/email";
import { transactionalMailOf } from "@/lib/providers/email/smtp";
import { CONFIRM_TOTAL_PER_HOUR, inboxKey, sendStartConfirmation, type ConfirmationDeps } from "./confirmation";
import { submitIntake } from "./submit";

const NOW = new Date("2026-12-28T15:10:00.000Z");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "intake-confirm-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function harness(over: Partial<ConfirmationDeps> = {}) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const clock = { now: NOW };
  const deps: ConfirmationDeps = {
    suppressed: async () => false,
    throttle: (rules) => takeSlots(rules, { now: clock.now, store: filesMagicLinkUseStore(dir) }),
    sender: () => ({
      async send(message) {
        expect(sendProblemOf(message)).toBeNull();
        sent.push(message);
      },
    }),
    log: (line) => logs.push(line),
    ...over,
  };
  return { deps, sent, logs, clock };
}

function form(): FormData {
  const fd = new FormData();
  const values = {
    businessName: "Lakeshore Roofing",
    trade: "roofing",
    ownerName: "Sam Ortiz",
    email: "sam@example.com",
    phone: "616-555-0199",
    city: "Holland",
    state: "MI",
    towns: "Zeeland",
    services: "Roof replacement",
    license: "2102000123",
    street: "412 Lake St",
    notes: "Visit https://spam.example",
    consent: "on",
  };
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

describe("the /start confirmation email", () => {
  it("says exactly the approved words, and nothing the sender typed", async () => {
    const { deps, sent, logs } = harness();
    expect(await sendStartConfirmation("sam@example.com", "203.0.113.9", deps)).toBe("sent");
    expect(sent).toEqual([
      {
        to: "sam@example.com",
        replyTo: CONTACT_INBOX,
        template: "start_received",
        data: {
          subject: "We have your request",
          text:
            "We got your request for a CustomerReady site. A person will read it and reply by email within 2 business days (Monday to Friday, not counting US federal holidays).\n\n" +
            "Sending it was free. If you did not send it, you can ignore this email.\n\n" +
            "CustomerReady, a product of The North Consulting, 2222 West Grand River Avenue STE A, Okemos, MI 48864",
        },
      },
    ]);
    expect(logs).toEqual(["[intake] confirmation sent"]);
    const mail = transactionalMailOf(sent[0]!, "hello@customerready.app");
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/sam@|Sam|Lakeshore|spam/);
  });

  it("the send gate refuses any other words, reply address or list of recipients", () => {
    const good = buildStartReceivedEmail("sam@example.com");
    expect(sendProblemOf(good)).toBeNull();
    for (const bad of [
      { ...good, data: { ...good.data, text: `${good.data.text}\nhttps://spam.example` } },
      { ...good, data: { ...good.data, subject: "Hi Sam" } },
      { ...good, data: { ...good.data, note: "x" } },
      { ...good, replyTo: "other@example.com" },
      { ...good, to: "a@example.com,b@example.com" },
    ]) {
      expect(sendProblemOf(bad as EmailMessage)?.kind).toBe("invalid_request");
    }
  });

  it("one inbox gets one a day, however the address is spelled", async () => {
    const { deps, sent, clock } = harness();
    expect(await sendStartConfirmation("sam.ortiz@gmail.com", "a", deps)).toBe("sent");
    expect(await sendStartConfirmation("SamOrtiz+1@googlemail.com", "b", deps)).toBe("limited");
    clock.now = new Date(NOW.getTime() + 24 * 3_600_000);
    expect(await sendStartConfirmation("sam.ortiz@gmail.com", "a", deps)).toBe("sent");
    expect(sent).toHaveLength(2);
    expect(inboxKey("A.b+x@Example.com")).toBe("a.b@example.com");
    expect(inboxKey("+x@example.com")).toBe("+x@example.com");
  });

  it("one network address causes three an hour, and everyone together thirty", async () => {
    const { deps, sent } = harness();
    for (let i = 0; i < 4; i += 1) await sendStartConfirmation(`one${i}@example.com`, "same", deps);
    expect(sent).toHaveLength(3);
    for (let i = 0; i < 40; i += 1) await sendStartConfirmation(`many${i}@example.com`, `client-${i}`, deps);
    expect(sent).toHaveLength(CONFIRM_TOTAL_PER_HOUR);
  });

  it("sends nothing to a do-not-email address, or when the list, the limits or the sender fail", async () => {
    const boom = async () => {
      throw new Error("sam@example.com");
    };
    const cases: Array<[Partial<ConfirmationDeps>, string]> = [
      [{ suppressed: async () => true }, "do_not_email"],
      [{ suppressed: boom }, "failed"],
      [{ throttle: boom }, "failed"],
      [{ sender: () => null }, "no_sender"],
      [{ sender: () => ({ send: boom }) }, "failed"],
    ];
    for (const [over, outcome] of cases) {
      const { deps, sent, logs } = harness(over);
      expect(await sendStartConfirmation("sam@example.com", "c", deps)).toBe(outcome);
      expect(sent).toEqual([]);
      expect(logs).toEqual([`[intake] confirmation ${outcome}`]);
    }
  });

  it("follows a stored request only, and a throw never loses it", async () => {
    const insert = vi.fn(async () => ({ id: "1" }));
    const confirm = vi.fn(() => {
      throw new Error("no");
    });
    const base = { store: { insert }, throttle: async () => ({ ok: true }) as const, client: "c", confirm };
    expect(await submitIntake(form(), base)).toEqual({ status: "sent" });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);

    confirm.mockClear();
    const down = { insert: async () => Promise.reject(new Error("db")) };
    expect((await submitIntake(form(), { ...base, store: down })).status).toBe("unavailable");
    expect((await submitIntake(form(), { ...base, throttle: async () => ({ ok: false, reason: "rate_limited" }) as const })).status).toBe("limited");
    expect(confirm).not.toHaveBeenCalled();
  });
});
