import { describe, expect, it } from "vitest";
import { classifyCall, memoryCallTracking, RECORDING_OFF_ACTION, RECORDING_ON_ACTION } from "./call-tracking";

const T0 = new Date("2026-11-10T15:00:00Z");
const A = "alpha-roofing";
const B = "bravo-roofing";
const sid = (n: number) => `CA${n.toString(16).padStart(32, "0")}`;
const pn = (n: number) => `PN${n.toString(16).padStart(32, "0")}`;
const ACCT = `AC${"a".repeat(32)}`;
const num = (e164: string, forwardTo: string, n: number) => ({ source: "site" as const, e164, providerSid: pn(n), providerAccount: ACCT, forwardTo, at: T0 });

describe("classifyCall", () => {
  it("is in progress until the dial ends", () => expect(classifyCall(null, null)).toBe("in_progress"));
  it("a person or an unknown answer is answered", () => {
    expect(classifyCall("completed", "human")).toBe("answered");
    expect(classifyCall("completed", "unknown")).toBe("answered");
    expect(classifyCall("completed", null)).toBe("answered");
  });
  it("a machine on the owner's leg is voicemail", () => {
    expect(classifyCall("completed", "machine_start")).toBe("voicemail");
    expect(classifyCall("completed", "machine_end_beep")).toBe("voicemail");
  });
  it("no answer, busy, failed and canceled are missed", () => {
    for (const s of ["no-answer", "busy", "failed", "canceled"]) expect(classifyCall(s, null)).toBe("missed");
  });
});

describe("memoryCallTracking", () => {
  it("a new number records nothing and shows the caller's number by default", async () => {
    const store = memoryCallTracking();
    const row = await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    expect(row).toMatchObject({ recordingEnabled: false, recordingGrantId: null, callerIdMode: "caller", releasedAt: null });
  });

  it("one live number per tenant and source, and one tenant per number", async () => {
    const store = memoryCallTracking();
    await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    await expect(store.saveNumber(A, num("+16165550101", "+16165550134", 2))).rejects.toMatchObject({ kind: "conflict" });
    await expect(store.saveNumber(B, num("+16165550100", "+16165550199", 3))).rejects.toMatchObject({ kind: "conflict" });
    await expect(store.saveNumber(B, num("+16165550102", "+16165550102", 4))).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("tenant isolation: slug A never reads or changes slug B's numbers, calls, grants or actions", async () => {
    const store = memoryCallTracking();
    const a = await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    const b = await store.saveNumber(B, num("+13135550100", "+13135550134", 2));
    await store.recordCallStart(b, { providerCallSid: sid(1), caller: "+12485550111", at: T0 });
    await store.enableRecording(B, b.id, { by: "owner:b", evidence: "I agree.", at: T0 });
    expect(await store.calls(A)).toEqual([]);
    expect(await store.recordingGrants(A)).toEqual([]);
    expect(await store.actions(A)).toEqual([]);
    expect((await store.activeNumbers(A)).map((n) => n.id)).toEqual([a.id]);
    await expect(store.setCallerIdMode(A, b.id, "tracking")).rejects.toMatchObject({ kind: "not_found" });
    await expect(store.enableRecording(A, b.id, { by: "owner:a", evidence: "x", at: T0 })).rejects.toMatchObject({ kind: "not_found" });
    await expect(store.disableRecording(A, b.id, { by: "owner:a", at: T0 })).rejects.toMatchObject({ kind: "not_found" });
  });

  it("recording on writes a grant and an action_log row naming it; off revokes the grant and logs against it", async () => {
    const store = memoryCallTracking();
    const n = await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    const on = await store.enableRecording(A, n.id, { by: "owner:acct-1", evidence: "The exact words.", at: T0 });
    expect(on.number).toMatchObject({ recordingEnabled: true, recordingGrantId: on.grant.id });
    expect(on.grant).toMatchObject({ class: "call_recording", method: "portal_toggle", evidence: "The exact words.", revokedAt: null, grantedBy: "owner:acct-1" });
    expect(on.action).toMatchObject({ consentGrantId: on.grant.id, action: RECORDING_ON_ACTION });
    await expect(store.enableRecording(A, n.id, { by: "owner:acct-1", evidence: "again", at: T0 })).rejects.toMatchObject({ kind: "conflict" });
    const later = new Date(T0.getTime() + 60_000);
    const off = await store.disableRecording(A, n.id, { by: "owner:acct-1", at: later });
    expect(off.number).toMatchObject({ recordingEnabled: false, recordingGrantId: null });
    expect(off.action).toMatchObject({ consentGrantId: on.grant.id, action: RECORDING_OFF_ACTION });
    expect((await store.recordingGrants(A))[0]!.revokedAt).toBe(later.toISOString());
    await expect(store.disableRecording(A, n.id, { by: "owner:acct-1", at: later })).rejects.toMatchObject({ kind: "conflict" });
  });

  it("refuses to record consent without the words shown", async () => {
    const store = memoryCallTracking();
    const n = await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    await expect(store.enableRecording(A, n.id, { by: "owner:x", evidence: "  ", at: T0 })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(store.grants).toEqual([]);
  });

  it("logs a call once per SID, merges callbacks in any order, and reads newest first", async () => {
    const store = memoryCallTracking();
    const n = await store.saveNumber(A, num("+16165550100", "+16165550134", 1));
    const first = await store.recordCallStart(n, { providerCallSid: sid(1), caller: "+12485550111", at: T0 });
    const again = await store.recordCallStart(n, { providerCallSid: sid(1), caller: "+12485550111", at: T0 });
    expect(again.id).toBe(first.id);
    await store.recordCallStart(n, { providerCallSid: sid(2), caller: "anonymous", at: new Date(T0.getTime() + 1000) });
    // Dial result first, machine detection second.
    await store.applyCallEvent(sid(1), { dialStatus: "completed", durationSeconds: 42 });
    const done = await store.applyCallEvent(sid(1), { answeredBy: "machine_start" });
    expect(done).toMatchObject({ status: "voicemail", durationSeconds: 42, source: "site", caller: "+12485550111" });
    const rows = await store.calls(A);
    expect(rows.map((r) => r.providerCallSid)).toEqual([sid(2), sid(1)]);
    expect(rows[0]!.caller).toBeNull();
    expect(await store.applyCallEvent(sid(9), { dialStatus: "completed" })).toBeNull();
  });
});
