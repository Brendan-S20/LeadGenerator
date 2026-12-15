import { describe, expect, it, vi } from "vitest";
import { ownerCallView, provisionSiteNumber, setCallerId, turnRecordingOff, turnRecordingOn } from "./owner";
import { COMMAND, GROWTH, OWNER_PHONE, ORIGIN, world } from "./testing";
import { CALL_TRACKING_LIVE } from "./flag";

const owner = { businessName: "Alpha Roofing", phone: OWNER_PHONE, timeZone: "America/Detroit" };
const noFilter = { from: null, to: null, source: null };

describe("call tracking flag", () => {
  it("ships false", () => expect(CALL_TRACKING_LIVE).toBe(false));
});

describe("provisionSiteNumber", () => {
  it("with the flag off, refuses before searching or buying", async () => {
    const w = world();
    expect(await provisionSiteNumber("alpha", COMMAND, owner, { ...w.deps, live: false })).toBe("off");
    expect(await provisionSiteNumber("alpha", COMMAND, owner, { store: w.store, telephony: w.telephony, origin: ORIGIN })).toBe("off");
    expect(w.telephony.searches).toEqual([]);
    expect(w.telephony.purchases).toEqual([]);
  });

  it("refuses every plan but Command, and a canceled Command plan", async () => {
    const w = world();
    expect(await provisionSiteNumber("alpha", GROWTH, owner, w.deps)).toBe("off");
    expect(await provisionSiteNumber("alpha", { state: "canceled", tier: "command" }, owner, w.deps)).toBe("off");
    expect(w.telephony.purchases).toEqual([]);
  });

  it("a test tenant gets one local number in its own area code, forwarding to the owner's phone (mocked Twilio)", async () => {
    const w = world();
    expect(await provisionSiteNumber("alpha", COMMAND, owner, w.deps)).toBe("provisioned");
    expect(w.telephony.searches).toEqual(["616"]);
    expect(w.telephony.purchases[0]).toMatchObject({ e164: "+16165550100", voiceUrl: `${ORIGIN}/api/telephony/twilio/voice` });
    expect(await w.store.activeNumber("alpha", "site")).toMatchObject({
      e164: "+16165550100",
      forwardTo: "+16165550134",
      recordingEnabled: false,
      callerIdMode: "caller",
    });
    // Never a second purchase.
    expect(await provisionSiteNumber("alpha", COMMAND, owner, w.deps)).toBe("exists");
    expect(w.telephony.purchases).toHaveLength(1);
  });

  it("needs the owner's phone, a free number and a webhook origin", async () => {
    const w = world();
    expect(await provisionSiteNumber("alpha", COMMAND, { phone: null }, w.deps)).toBe("no_phone");
    expect(await provisionSiteNumber("alpha", COMMAND, { phone: "(906) 555-0100" }, w.deps)).toBe("no_number");
    expect(await provisionSiteNumber("alpha", COMMAND, owner, { ...w.deps, origin: null })).toBe("failed");
    expect(w.telephony.purchases).toEqual([]);
  });

  it("a provider failure stores nothing", async () => {
    const w = world();
    const telephony = { ...w.telephony, purchaseNumber: vi.fn(async () => { throw new Error("refused"); }) };
    expect(await provisionSiteNumber("alpha", COMMAND, owner, { ...w.deps, telephony })).toBe("failed");
    expect(await w.store.activeNumber("alpha", "site")).toBeNull();
  });

  it("a save failure gives the number back, and the next try can buy one", async () => {
    const w = world();
    const store = { ...w.store, saveNumber: vi.fn(async () => { throw new Error("save"); }) };
    expect(await provisionSiteNumber("alpha", COMMAND, owner, { ...w.deps, store })).toBe("failed");
    expect(w.telephony.released).toHaveLength(1);
    expect(w.telephony.purchases).toEqual([]);
    expect(await w.store.activeNumber("alpha", "site")).toBeNull();
    expect(await provisionSiteNumber("alpha", COMMAND, owner, w.deps)).toBe("provisioned");
    expect(w.telephony.purchases).toHaveLength(1);
  });

  it("two overlapping buys keep one number", async () => {
    const w = world();
    const [a, b] = await Promise.all([
      provisionSiteNumber("alpha", COMMAND, owner, w.deps),
      provisionSiteNumber("alpha", COMMAND, owner, w.deps),
    ]);
    expect([a, b].sort()).toEqual(["exists", "provisioned"]);
    expect(w.telephony.purchases).toHaveLength(1);
  });
});

describe("owner settings and recording consent", () => {
  async function ready() {
    const w = world();
    await provisionSiteNumber("alpha", COMMAND, owner, w.deps);
    return w;
  }

  it("recording is off for a new tenant", async () => {
    const w = await ready();
    const view = await ownerCallView("alpha", COMMAND, owner, noFilter, w.deps);
    expect(view.kind).toBe("ready");
    if (view.kind !== "ready") return;
    expect(view.number.recordingEnabled).toBe(false);
    expect(view.grant).toBeNull();
    expect(w.store.grants).toEqual([]);
  });

  it("turning recording on needs the box; with it, the grant holds the exact statement and action_log names the grant", async () => {
    const w = await ready();
    expect(await turnRecordingOn("alpha", COMMAND, { agreed: false, businessName: "Alpha Roofing", by: "owner:acct-1" }, w.deps)).toBe("agree");
    expect(w.store.grants).toEqual([]);
    expect(await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha Roofing", by: "owner:acct-1" }, w.deps)).toBe("recording_on");
    const view = await ownerCallView("alpha", COMMAND, owner, noFilter, w.deps);
    if (view.kind !== "ready") throw new Error("not ready");
    expect(view.grant).not.toBeNull();
    expect(view.grant!.evidence).toBe(view.statement);
    expect(view.grant!.evidence).toContain(view.notice);
    expect(w.store.log).toHaveLength(1);
    expect(w.store.log[0]).toMatchObject({ consentGrantId: view.grant!.id, action: "call_tracking.recording_on", class: "call_recording" });
  });

  it("turning recording off revokes the grant and logs it, on any plan", async () => {
    const w = await ready();
    await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha Roofing", by: "owner:acct-1" }, w.deps);
    expect(await turnRecordingOff("alpha", { by: "owner:acct-1" }, w.deps)).toBe("recording_off");
    expect(w.store.grants[0]!.revokedAt).not.toBeNull();
    expect(w.store.log.map((r) => r.action)).toEqual(["call_tracking.recording_on", "call_tracking.recording_off"]);
  });

  it("with the flag off, turning recording off refuses before reading or writing the store (#166)", async () => {
    const w = await ready();
    await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha Roofing", by: "owner:acct-1" }, w.deps);
    const activeNumber = vi.spyOn(w.store, "activeNumber");
    const disableRecording = vi.spyOn(w.store, "disableRecording");
    expect(await turnRecordingOff("alpha", { by: "owner:acct-1" }, { ...w.deps, live: false })).toBe("off");
    // No `live` given: the shipped flag decides, and it is false.
    expect(await turnRecordingOff("alpha", { by: "owner:acct-1" }, { store: w.store, telephony: w.telephony, origin: ORIGIN })).toBe("off");
    expect(activeNumber).not.toHaveBeenCalled();
    expect(disableRecording).not.toHaveBeenCalled();
    expect(w.store.grants[0]!.revokedAt).toBeNull();
    expect(w.store.log.map((r) => r.action)).toEqual(["call_tracking.recording_on"]);
  });

  it("caller ID mode saves a known mode only", async () => {
    const w = await ready();
    expect(await setCallerId("alpha", COMMAND, "tracking", w.deps)).toBe("callerid");
    expect((await w.store.activeNumber("alpha", "site"))!.callerIdMode).toBe("tracking");
    expect(await setCallerId("alpha", COMMAND, "owner", w.deps)).toBe("failed");
  });

  it("the view is hidden for other plans and with the flag off, and asks for a number when none exists", async () => {
    const w = world();
    expect((await ownerCallView("alpha", GROWTH, owner, noFilter, w.deps)).kind).toBe("hidden");
    expect((await ownerCallView("alpha", COMMAND, owner, noFilter, { ...w.deps, live: false })).kind).toBe("hidden");
    expect(await ownerCallView("alpha", COMMAND, owner, noFilter, w.deps)).toEqual({ kind: "none", phoneOnRecord: true });
  });
});
