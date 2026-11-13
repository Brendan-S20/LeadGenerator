import { describe, expect, it } from "vitest";
import { fakeCommandService } from "@/lib/providers/db/command-service-fake";
import type { EmailMessage } from "@/lib/providers/email";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { renderMail } from "@/lib/providers/email/smtp";
import type { TransactionalEmail } from "@/lib/providers/types";
import { bookCall, cancelCall, moveCall, ownerCommandView, type CallParty } from "./calls";
import { COMMAND_SENDER_ADDRESS, COMMAND_SUPPORT_ADDRESS, DEFAULT_NAMED_CONTACT } from "./contact";
import { COMMAND_SERVICE_ENABLED } from "./flag";
import { callUid } from "./ics";
import { CONTACT_INBOX, CONTACT_INBOX_LIVE } from "@/app/control/_components/launch-flags";
import { commandServiceOn } from "./store";

/**
 * Issue #70, acceptance 3 and 4: the named contact and the call booking show
 * for Command owners only; a Command owner books, moves and cancels a call;
 * the owner and the named contact each get the email with a calendar file,
 * from and replying to the support address.
 */

const SLUG = "alpha-roofing";
const T0 = new Date("2026-11-02T15:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const COMMAND = { state: "active" as const, tier: "command" as const };
const PARTY: CallParty = { businessName: "Alpha Roofing", hasPhone: true, ownerEmail: "Owner@Alpha.example", timeZone: "America/Detroit" };

function setup() {
  const table = fakeCommandService({ tenantOrThrow: (_op, s) => ({ id: s }), tenantBySlug: (s) => ({ id: s }), slugOf: (id) => id }).commandService;
  const sent: EmailMessage[] = [];
  const email: TransactionalEmail = {
    kind: "transactional",
    async send(message) {
      const problem = sendProblemOf(message, {});
      if (problem) throw new Error(problem.message);
      sent.push(message);
    },
  };
  return { table, sent, deps: { table, email, enabled: true, now: T0 } };
}

const slot = (table: ReturnType<typeof setup>["table"], hours: number, minutes = 30) =>
  table.addSlot({ startsAt: new Date(T0.getTime() + hours * HOUR), minutes, by: "ops:1", at: T0 });

describe("the flag and the plan", () => {
  it("the committed flag is on, and the owner side still waits on the support inbox being proven live", () => {
    expect(COMMAND_SERVICE_ENABLED).toBe(true);
    expect(CONTACT_INBOX_LIVE).toBe(false);
    expect(commandServiceOn()).toBe(false);
    expect(commandServiceOn(true, false)).toBe(false);
    expect(commandServiceOn(false, true)).toBe(false);
    expect(commandServiceOn(true, true)).toBe(true);
  });

  it("refuses to book for a site with no phone, since the call goes to that number", async () => {
    const { table, deps, sent } = setup();
    const s = await slot(table, 48);
    expect(await bookCall(SLUG, COMMAND, { slotId: s.id, by: "owner:a", party: { ...PARTY, hasPhone: false } }, deps)).toEqual({ ok: false, reason: "no_phone" });
    expect(await table.bookingOf(SLUG)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("an operator may name only one of our own addresses as the contact", async () => {
    const { table } = setup();
    await expect(table.setContact(SLUG, { email: "pat@gmail.com", by: "ops:1", at: T0 })).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("shows nothing while the flag is off, and nothing to Foundation, Growth, a canceled plan or a prospect", async () => {
    const { deps } = setup();
    expect(await ownerCommandView(SLUG, COMMAND, { ...deps, enabled: false })).toEqual({ kind: "hidden" });
    for (const sub of [
      { state: "active" as const, tier: "foundation" as const },
      { state: "active" as const, tier: "growth" as const },
      { state: "canceled" as const, tier: "command" as const },
      { state: "claimed" as const, tier: null },
    ]) {
      expect(await ownerCommandView(SLUG, sub, deps)).toEqual({ kind: "hidden" });
    }
  });

  it("every owner action refuses off-plan and with the flag off, before any write", async () => {
    const { table, deps, sent } = setup();
    const s = await slot(table, 48);
    const growth = { state: "active" as const, tier: "growth" as const };
    expect(await bookCall(SLUG, growth, { slotId: s.id, by: "owner:a", party: PARTY }, deps)).toEqual({ ok: false, reason: "unavailable" });
    expect(await bookCall(SLUG, COMMAND, { slotId: s.id, by: "owner:a", party: PARTY }, { ...deps, enabled: false })).toEqual({ ok: false, reason: "unavailable" });
    expect(await table.bookingOf(SLUG)).toBeNull();
    expect(sent).toEqual([]);
  });
});

describe("a Command owner", () => {
  it("sees the default named contact and the open times at least 24 hours out", async () => {
    const { table, deps } = setup();
    await slot(table, 12);
    const later = await slot(table, 30);
    const view = await ownerCommandView(SLUG, { state: "past_due", tier: "command" }, deps);
    expect(view).toMatchObject({ kind: "ready", contact: DEFAULT_NAMED_CONTACT, booking: null });
    expect(view.kind === "ready" && view.open.map((o) => o.id)).toEqual([later.id]);
    await table.setContact(SLUG, { email: "Pat@CustomerReady.app", by: "ops:1", at: T0 });
    expect(await ownerCommandView(SLUG, COMMAND, deps)).toMatchObject({ contact: "pat@customerready.app" });
  });

  it("books, moves and cancels, and each change emails the owner and the named contact with a calendar file", async () => {
    const { table, deps, sent } = setup();
    const first = await slot(table, 48);
    const second = await slot(table, 72, 45);
    await table.setContact(SLUG, { email: "pat@customerready.app", by: "ops:1", at: T0 });

    const booked = await bookCall(SLUG, COMMAND, { slotId: first.id, by: "owner:acct_a", party: PARTY }, deps);
    expect(booked).toMatchObject({ ok: true, kind: "booked", emailed: 2 });
    expect(sent.map((m) => m.to)).toEqual(["owner@alpha.example", "pat@customerready.app"]);
    for (const m of sent) {
      // Issue #83: From the branded hello@ address, Reply-To still the support inbox.
      expect(m).toMatchObject({ from: COMMAND_SENDER_ADDRESS, replyTo: COMMAND_SUPPORT_ADDRESS, template: "quarterly_call" });
      expect([(m as { from?: string }).from, (m as { replyTo?: string }).replyTo]).toEqual(["hello@customerready.app", CONTACT_INBOX]);
      if (m.template !== "quarterly_call") throw new Error("template");
      expect(m.data.ics.method).toBe("REQUEST");
      expect(m.data.ics.content).toContain("DTSTART:20261104T150000Z");
      expect(m.data.ics.content).toContain(`UID:${callUid(SLUG, new Date(first.startsAt))}`);
      expect(renderMail(m).text).toContain("Wed, Nov 4, 10:00 AM EST");
    }
    // The owner's view now shows the booking and the other time to move to.
    const view = await ownerCommandView(SLUG, COMMAND, deps);
    expect(view.kind === "ready" && view.booking?.slotId).toBe(first.id);
    expect(view.kind === "ready" && view.open.map((o) => o.id)).toEqual([second.id]);

    sent.length = 0;
    const bookingId = booked.ok ? booked.booking.id : "";
    const moved = await moveCall(SLUG, COMMAND, { bookingId, slotId: second.id, by: "owner:acct_a", party: PARTY }, deps);
    expect(moved).toMatchObject({ ok: true, kind: "moved", emailed: 2 });
    const movedMail = sent[0]!;
    if (movedMail.template !== "quarterly_call") throw new Error("template");
    // Same UID as the first booking, so the calendar replaces the event.
    expect(movedMail.data.ics.content).toContain(`UID:${callUid(SLUG, new Date(first.startsAt))}`);
    expect(movedMail.data.text).toContain("moved from Wed, Nov 4, 10:00 AM EST to Thu, Nov 5, 10:00 AM EST");

    sent.length = 0;
    const movedId = moved.ok ? moved.booking.id : "";
    const canceled = await cancelCall(SLUG, COMMAND, { bookingId: movedId, actor: "owner", party: PARTY }, deps);
    expect(canceled).toMatchObject({ ok: true, kind: "canceled", emailed: 2 });
    const cancelMail = sent[0]!;
    if (cancelMail.template !== "quarterly_call") throw new Error("template");
    expect(cancelMail.data.ics.method).toBe("CANCEL");
    expect(cancelMail.data.ics.content).toContain("STATUS:CANCELLED");
    expect(await table.bookingOf(SLUG)).toBeNull();
  });

  it("is refused a taken time, a time under 24 hours away, and someone else's booking", async () => {
    const { table, deps } = setup();
    const soon = await slot(table, 23);
    const s = await slot(table, 48);
    expect(await bookCall(SLUG, COMMAND, { slotId: soon.id, by: "owner:a", party: PARTY }, deps)).toEqual({ ok: false, reason: "late" });
    const other = await bookCall("bravo-roofing", COMMAND, { slotId: s.id, by: "owner:b", party: PARTY }, deps);
    expect(await bookCall(SLUG, COMMAND, { slotId: s.id, by: "owner:a", party: PARTY }, deps)).toEqual({ ok: false, reason: "taken" });
    expect(await bookCall(SLUG, COMMAND, { slotId: "not-an-id", by: "owner:a", party: PARTY }, deps)).toEqual({ ok: false, reason: "taken" });
    const id = other.ok ? other.booking.id : "";
    expect(await cancelCall(SLUG, COMMAND, { bookingId: id, actor: "owner", party: PARTY }, deps)).toEqual({ ok: false, reason: "missing" });
    expect(await table.bookingOf("bravo-roofing")).not.toBeNull();
  });

  it("an operator's cancel works with the flag off and sends nothing then", async () => {
    const { table, deps, sent } = setup();
    const s = await slot(table, 48);
    const booked = await bookCall(SLUG, COMMAND, { slotId: s.id, by: "owner:a", party: PARTY }, deps);
    sent.length = 0;
    const id = booked.ok ? booked.booking.id : "";
    expect(await cancelCall(SLUG, COMMAND, { bookingId: id, actor: "ops", party: PARTY }, { ...deps, enabled: false })).toMatchObject({ ok: true, emailed: 0 });
    expect(sent).toEqual([]);
  });
});

describe("the email gate", () => {
  it("refuses a call email from or replying to any other address, or without its calendar file", async () => {
    const { table, deps, sent } = setup();
    const s = await slot(table, 48);
    await bookCall(SLUG, COMMAND, { slotId: s.id, by: "owner:a", party: PARTY }, deps);
    const good = sent[0]!;
    expect(sendProblemOf(good, {})).toBeNull();
    expect(sendProblemOf({ ...good, from: "ops@example.com" } as EmailMessage, {})).not.toBeNull();
    expect(sendProblemOf({ ...good, replyTo: "ops@example.com" } as EmailMessage, {})).not.toBeNull();
    if (good.template !== "quarterly_call") throw new Error("template");
    expect(sendProblemOf({ ...good, data: { ...good.data, ics: { ...good.data.ics, content: "hello" } } }, {})).not.toBeNull();
    expect(sendProblemOf({ ...good, data: { ...good.data, ics: { ...good.data.ics, method: "CANCEL" } } }, {})).not.toBeNull();
  });
});
