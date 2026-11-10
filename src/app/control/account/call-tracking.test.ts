import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CallTrackingSection, callTrackingMessage } from "./call-tracking";
import { OpsCallTrackingSection } from "../ops/prospects/[slug]/call-tracking-section";
import { ownerCallView, provisionSiteNumber, turnRecordingOn } from "@/app/_lib/call-tracking/owner";
import { opsCallView } from "@/app/_lib/call-tracking/ops";
import { RECORDING_NOTICE } from "@/app/_lib/call-tracking/copy";
import { COMMAND, OWNER_PHONE, callSid, world } from "@/app/_lib/call-tracking/testing";

const noop = async () => {};
const actions = { provisionAction: noop, callerIdAction: noop, recordingOnAction: noop, recordingOffAction: noop };
const owner = { businessName: "Alpha Roofing", phone: OWNER_PHONE, timeZone: "America/Detroit" };
const noFilter = { from: null, to: null, source: null };
const TELLS = /\u2014|seamless|robust|elevate|unlock|delve|not just/i;

async function ready(recording = false) {
  const w = world();
  await provisionSiteNumber("alpha", COMMAND, { phone: OWNER_PHONE }, w.deps);
  if (recording) await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha Roofing", by: "owner:1" }, w.deps);
  const n = (await w.store.activeNumber("alpha", "site"))!;
  await w.store.recordCallStart(n, { providerCallSid: callSid(1), caller: "+12485550111", at: new Date("2026-11-10T15:00:00Z") });
  await w.store.applyCallEvent(callSid(1), { dialStatus: "completed", durationSeconds: 125, answeredBy: "human" });
  return w;
}

describe("CallTrackingSection", () => {
  it("renders nothing while hidden or unread", () => {
    expect(renderToStaticMarkup(h(CallTrackingSection, { view: { kind: "hidden" }, timeZone: "America/Detroit", ...actions }))).toBe("");
    expect(renderToStaticMarkup(h(CallTrackingSection, { view: null, timeZone: "America/Detroit", ...actions }))).toBe("");
  });

  it("offers a number when there is none", () => {
    const html = renderToStaticMarkup(h(CallTrackingSection, { view: { kind: "none", phoneOnRecord: true }, timeZone: "America/Detroit", ...actions }));
    expect(html).toContain("Get my tracking number");
  });

  it("shows the number, the forward, recording off with the statement and an unticked box, the log with filters and the CSV link", async () => {
    const w = await ready();
    const view = await ownerCallView("alpha", COMMAND, owner, noFilter, w.deps);
    const html = renderToStaticMarkup(h(CallTrackingSection, { view: view, timeZone: "America/Detroit", ...actions }));
    expect(html).toContain("(616) 555-0100");
    expect(html).toContain("Rings (616) 555-0134");
    expect(html).toContain("Recording is off.");
    expect(html).toMatch(/<input type="checkbox" required="" name="agree" value="yes"\/>/);
    expect(html).not.toMatch(/name="agree"[^>]*checked/);
    expect(html).toContain("Turn on recording");
    expect(html).toContain('name="c_from"');
    expect(html).toContain('name="c_source"');
    expect(html).toContain('href="/account/calls/csv"');
    expect(html).toContain("(248) 555-0111");
    expect(html).toContain("2:05");
    expect(html).toContain("Answered");
    expect(html).toContain("Website");
    expect(html).not.toMatch(TELLS);
  });

  it("with recording on, shows the notice callers hear and the off button", async () => {
    const w = await ready(true);
    const view = await ownerCallView("alpha", COMMAND, owner, { from: "2026-11-01", to: null, source: "site" }, w.deps);
    const html = renderToStaticMarkup(h(CallTrackingSection, { view: view, timeZone: "America/Detroit", ...actions }));
    expect(html).toContain(RECORDING_NOTICE);
    expect(html).toContain("Turn off recording");
    expect(html).toContain('href="/account/calls/csv?from=2026-11-01&amp;source=site"');
  });

  it("every owner message is fixed copy with no tells", () => {
    for (const k of ["provisioned", "no_number", "agree", "failed", "nonsense"]) {
      const m = callTrackingMessage(k);
      if (k === "nonsense") expect(m).toBeUndefined();
      else expect(m!.line).not.toMatch(TELLS);
    }
  });
});

describe("OpsCallTrackingSection", () => {
  it("shows the same log read only, with the consent record, and no form", async () => {
    const w = await ready(true);
    const html = renderToStaticMarkup(h(OpsCallTrackingSection, { view: await opsCallView("alpha", w.store), timeZone: "America/Detroit", live: true }));
    expect(html).toContain("(616) 555-0100");
    expect(html).toContain("Recording consent");
    expect(html).toContain("call_tracking.recording_on");
    expect(html).toContain("(248) 555-0111");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("renders nothing while CALL_TRACKING_LIVE is false", async () => {
    const w = await ready();
    expect(renderToStaticMarkup(h(OpsCallTrackingSection, { view: await opsCallView("alpha", w.store), timeZone: "America/Detroit", live: false }))).toBe("");
  });

  it("reads nothing across tenants", async () => {
    const w = await ready();
    const view = await opsCallView("bravo", w.store);
    expect(view).toMatchObject({ kind: "ready", numbers: [], calls: [], grants: [] });
  });
});
