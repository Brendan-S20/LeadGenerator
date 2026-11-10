import { describe, expect, it } from "vitest";
import { forwardTwiml, plainForwardTwiml, rejectTwiml } from "./twiml";

const base = {
  forwardTo: "+16165550134" as const,
  callerId: "+13135550199" as const,
  dialActionUrl: "https://c.test/api/telephony/twilio/dial",
  amdCallbackUrl: "https://c.test/api/telephony/twilio/amd",
};

describe("forwardTwiml", () => {
  it("dials the owner with the chosen caller ID, asks who answered, and records nothing by default", () => {
    const xml = forwardTwiml({ ...base, recordingNotice: null });
    expect(xml).toContain('<Dial callerId="+13135550199"');
    expect(xml).toContain(">+16165550134</Number>");
    expect(xml).toContain('machineDetection="Enable"');
    expect(xml).toContain('action="https://c.test/api/telephony/twilio/dial"');
    expect(xml).not.toContain("record=");
    expect(xml).not.toContain("<Say>");
  });

  it("with recording on, speaks the notice before the dial and records from answer", () => {
    const xml = forwardTwiml({ ...base, recordingNotice: "Calls are recorded & kept <private>." });
    const say = xml.indexOf("<Say>");
    const dial = xml.indexOf("<Dial");
    expect(say).toBeGreaterThan(-1);
    expect(say).toBeLessThan(dial);
    expect(xml).toContain("Calls are recorded &amp; kept &lt;private&gt;.");
    expect(xml).toContain('record="record-from-answer-dual"');
  });

  it("refuses a number that is not E.164", () => {
    expect(() => forwardTwiml({ ...base, forwardTo: "6165550134" as never, recordingNotice: null })).toThrow();
    expect(() => forwardTwiml({ ...base, callerId: '+1616"><Hangup/>' as never, recordingNotice: null })).toThrow();
  });

  it("rejects without forwarding", () => {
    expect(rejectTwiml()).toContain("<Reject/>");
    expect(rejectTwiml()).not.toContain("<Dial");
  });
});

describe("plainForwardTwiml", () => {
  it("dials with nothing else: no record, notice, detection or callback", () => {
    const xml = plainForwardTwiml({ forwardTo: "+16165550134", callerId: "+12485550111" });
    expect(xml).toContain('<Dial callerId="+12485550111" timeout="20"><Number>+16165550134</Number></Dial>');
    expect(xml).not.toMatch(/record=|<Say>|machineDetection|action=/);
  });
  it("refuses a number that is not E.164", () => {
    expect(() => plainForwardTwiml({ forwardTo: "6165550134" as never, callerId: "+12485550111" })).toThrow();
  });
});
