import { describe, expect, it } from "vitest";
import { ownerReply, ownerSmsView, saveTextBackTemplate } from "./owner";
import { sendText } from "./send";
import { CUSTOMER, DAYTIME, messageSid, NIGHT, OTHER, smsWorld, SUB_SID } from "./testing";

async function inboundFrom(w: Awaited<ReturnType<typeof smsWorld>>, from: string, at: Date, n = 1) {
  await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: from, businessNumber: "+16165550100", body: "hi", segments: 1, providerSid: messageSid(n), at });
}

describe("the one send path", () => {
  it("a suppressed number gets nothing: the check is inside the send, every time", async () => {
    const w = await smsWorld();
    await inboundFrom(w, CUSTOMER, DAYTIME);
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_out", source: "keyword_stop", evidence: "test words", at: DAYTIME });
    for (const kind of ["reply", "text_back"] as const) {
      expect(await sendText(w.tenant, { to: CUSTOMER, body: "Still there?", kind }, w.deps)).toEqual({ ok: false, reason: "suppressed" });
    }
    expect(w.messaging.sent).toHaveLength(0);
    expect(w.sms.messageRows.filter((m) => m.direction === "outbound")).toHaveLength(0);
  });

  it("sends nothing until the campaign is approved", async () => {
    const w = await smsWorld({ approved: false });
    await inboundFrom(w, CUSTOMER, DAYTIME);
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Hello", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "not_registered" });
    for (const status of ["brand_pending", "campaign_pending", "rejected"] as const) {
      await w.sms.setRegistration("kent-plumbing", { status, reason: status === "rejected" ? "Website lacks SMS terms" : null, fault: status === "rejected" ? "ours" : null, at: DAYTIME });
      expect((await sendText(w.tenant, { to: CUSTOMER, body: "Hello", kind: "reply" }, w.deps)).ok).toBe(false);
    }
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("refuses with the flag off or on another plan, before reading the store", async () => {
    const w = await smsWorld();
    await inboundFrom(w, CUSTOMER, DAYTIME);
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Hi", kind: "reply" }, { ...w.deps, live: false })).toEqual({ ok: false, reason: "disabled" });
    const foundation = { ...w.tenant, subscription: { ...w.tenant.subscription, tier: "foundation" as const } };
    expect(await sendText(foundation, { to: CUSTOMER, body: "Hi", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "disabled" });
    const growthOff = { ...w.tenant, subscription: { ...w.tenant.subscription, tier: "growth" as const } };
    expect(await sendText(growthOff, { to: CUSTOMER, body: "Hi", kind: "reply" }, { ...w.deps, live: false })).toEqual({ ok: false, reason: "disabled" });
    const canceled = { ...w.tenant, subscription: { ...w.tenant.subscription, state: "canceled" as const } };
    expect(await sendText(canceled, { to: CUSTOMER, body: "Hi", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "disabled" });
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("a reply goes only to someone who texted first, and from the business number in its subaccount", async () => {
    const w = await smsWorld();
    expect(await sendText(w.tenant, { to: OTHER, body: "Hi", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "no_consent" });
    await inboundFrom(w, CUSTOMER, DAYTIME);
    const out = await sendText(w.tenant, { to: CUSTOMER, body: "Thursday at 10 works.", kind: "reply" }, w.deps);
    expect(out.ok).toBe(true);
    expect(w.messaging.sent).toEqual([{ account: SUB_SID, from: "+16165550100", to: CUSTOMER, body: "Thursday at 10 works." }]);
  });

  it("a keypress allows the one text-back, never an owner reply (compliance fix A)", async () => {
    const w = await smsWorld();
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "test words", promptVersion: "d".repeat(64), at: DAYTIME });
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Want a quote?", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "no_consent" });
    await w.sms.appendConsent("kent-plumbing", { phone: OTHER, event: "opt_in", source: "keyword_start", evidence: "test words", at: DAYTIME });
    expect(await sendText(w.tenant, { to: OTHER, body: "Hello", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "no_consent" });
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("a text-back needs the caller's keypress", async () => {
    const w = await smsWorld();
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Hi", kind: "text_back" }, w.deps)).toEqual({ ok: false, reason: "no_consent" });
  });

  it("quiet hours: no text that is not a reply between 8 PM and 8 AM local", async () => {
    const w = await smsWorld({ now: NIGHT });
    // Texted us two days ago: a reply now would start a new conversation at 11 PM.
    await inboundFrom(w, CUSTOMER, new Date(NIGHT.getTime() - 48 * 60 * 60 * 1000));
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Following up", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "quiet_hours" });
    // Texted us ten minutes ago: answering is a reply, allowed at night.
    await inboundFrom(w, CUSTOMER, new Date(NIGHT.getTime() - 10 * 60 * 1000), 2);
    expect((await sendText(w.tenant, { to: CUSTOMER, body: "Got it", kind: "reply" }, w.deps)).ok).toBe(true);
  });

  it("the send path's 8 PM to 8 AM boundaries for a non-reply, in the recipient's zone: 7:59 PM and 8:00 AM send, 8:00 PM and 7:59 AM do not", async () => {
    for (const [iso, ok] of [
      ["2026-11-11T00:59:00Z", true], // 7:59 PM Detroit
      ["2026-11-11T01:00:00Z", false], // 8:00 PM
      ["2026-11-10T12:59:00Z", false], // 7:59 AM
      ["2026-11-10T13:00:00Z", true], // 8:00 AM
    ] as const) {
      const now = new Date(iso);
      const w = await smsWorld({ now });
      // Texted us two days before: not a reply, so quiet hours apply.
      await inboundFrom(w, CUSTOMER, new Date(now.getTime() - 48 * 60 * 60 * 1000));
      const out = await sendText(w.tenant, { to: CUSTOMER, body: "Following up", kind: "reply" }, w.deps);
      expect(out.ok, iso).toBe(ok);
      if (!ok) expect(out).toEqual({ ok: false, reason: "quiet_hours" });
    }
  });

  it("a failed provider send records nothing billable", async () => {
    const w = await smsWorld();
    await inboundFrom(w, CUSTOMER, DAYTIME);
    w.messaging.failNext = true;
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Hi", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "failed" });
    expect(w.sms.messageRows.filter((m) => m.direction === "outbound")).toHaveLength(0);
  });

  it("refuses an empty or oversized body", async () => {
    const w = await smsWorld();
    await inboundFrom(w, CUSTOMER, DAYTIME);
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "   ", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "invalid" });
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "x".repeat(1601), kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("owner inbox", () => {
  it("shows inbound texts as threads and the reply goes out from the business number", async () => {
    const w = await smsWorld();
    await inboundFrom(w, CUSTOMER, DAYTIME);
    expect(await ownerReply(w.tenant, { to: CUSTOMER, body: "On my way" }, w.deps)).toBe("sent");
    const view = await ownerSmsView(w.tenant, w.deps);
    expect(view.kind).toBe("ready");
    if (view.kind !== "ready") return;
    expect(view.threads).toHaveLength(1);
    expect(view.threads[0]!.messages.map((m) => [m.direction, m.body])).toEqual([
      ["inbound", "hi"],
      ["outbound", "On my way"],
    ]);
    expect(view.usage).toMatchObject({ texts: 2, textsIncluded: 1000, minutesIncluded: 1500 });
  });

  it("is hidden while the flag is off and for non-Command plans", async () => {
    const w = await smsWorld();
    expect(await ownerSmsView(w.tenant, { ...w.deps, live: false })).toEqual({ kind: "hidden" });
    expect(await ownerSmsView({ ...w.tenant, subscription: { ...w.tenant.subscription, tier: "foundation" } }, w.deps)).toEqual({ kind: "hidden" });
  });

  it("the owner approves, edits and turns off the missed-call text", async () => {
    const w = await smsWorld({ template: null });
    expect(await saveTextBackTemplate(w.tenant, "Hi, Kent Plumbing here.", w.deps)).toBe("template_saved");
    expect((await w.sms.account("kent-plumbing"))?.textBackTemplate).toBe("Hi, Kent Plumbing here.");
    expect(await saveTextBackTemplate(w.tenant, "line one\nline two", w.deps)).toBe("invalid");
    // INV-7 S9: the business by name, no offer, price or promotion.
    expect(await saveTextBackTemplate(w.tenant, "Sorry we missed you. Reply here.", w.deps)).toBe("template_name");
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing here. 20% off drain cleaning this week!", w.deps)).toBe("template_promo");
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing here. Free estimates, reply now.", w.deps)).toBe("template_promo");
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing: a service call is $89.", w.deps)).toBe("template_promo");
    // Not an offer: "feel free", "toll-free" and plain words pass.
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing here, feel free to reply with what you need.", w.deps)).toBe("template_saved");
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing here. Call our toll-free line or reply here.", w.deps)).toBe("template_saved");
    expect(await saveTextBackTemplate(w.tenant, "Kent Plumbing: big savings, 3 deals left.", w.deps)).toBe("template_promo");
    expect((await w.sms.account("kent-plumbing"))?.textBackTemplate).toBe("Kent Plumbing here. Call our toll-free line or reply here.");
    expect(await saveTextBackTemplate(w.tenant, null, w.deps)).toBe("template_off");
    expect((await w.sms.account("kent-plumbing"))?.textBackTemplate).toBeNull();
    expect(await saveTextBackTemplate(w.tenant, "Hi", { ...w.deps, live: false })).toBe("disabled");
  });
});
