import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { filesIntakeStore } from "@/app/_lib/intake/store";
import { submitIntake } from "@/app/_lib/intake/submit";
import { renderMail } from "@/lib/providers/email/smtp";
import { sendProblemOf } from "@/lib/providers/email/validate";
import type { EmailMessage } from "@/lib/providers/email";
import { alertIntakeReceived, intakeListLink, requestsInboxLink, type IntakeAlertDeps } from "./intake-alert";

/**
 * Issue #39: one ops alert per stored /start request, to OPS_ALERT_TO only,
 * with the business name, trade, city, state and the /ops/intake link, and
 * no phone, email, owner name or license. A failed send is logged by class
 * and never loses the request. Nothing here sends mail: the sender is the
 * provider's own validator over an in-memory list.
 */

const ENV = { OPS_ALERT_TO: "support@customerready.example", CONTROL_DOMAIN: "customerready.app" };
const NOW = new Date("2026-10-18T14:05:00.000Z");

function roofingForm(extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  const values: Record<string, string> = {
    businessName: "Lakeshore Roofing",
    trade: "roofing",
    website: "",
    ownerName: "Sam Ortiz",
    email: "sam@example.com",
    phone: "616-555-0199",
    city: "Holland",
    state: "MI",
    towns: "Zeeland",
    services: "Roof replacement",
    hours: "",
    license: "2102000123",
    street: "412 Lake St",
    notes: "We also do gutters.",
    consent: "on",
    ...extra,
  };
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

function harness(over: Partial<IntakeAlertDeps> = {}) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const deps: IntakeAlertDeps = {
    env: ENV,
    now: () => NOW,
    sender: (env) => ({
      async send(message) {
        const problem = sendProblemOf(message, env);
        if (problem) throw Object.assign(new Error(problem.message), { name: "EmailError", kind: problem.kind });
        sent.push(message);
      },
    }),
    log: (line) => logs.push(line),
    ...over,
  };
  return { deps, sent, logs };
}

const allow = async (): Promise<ThrottleVerdict> => ({ ok: true });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "intake-alert-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the new request alert", () => {
  it("one stored request sends exactly one alert with the name, trade, city, state and intake link", async () => {
    const { deps, sent, logs } = harness();
    const result = await submitIntake(roofingForm(), {
      store: filesIntakeStore(() => dir),
      throttle: allow,
      client: "203.0.113.9",
      notify: (record) => alertIntakeReceived(record, deps),
    });
    expect(result).toEqual({ status: "sent" });
    expect(readdirSync(dir)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      to: ENV.OPS_ALERT_TO,
      template: "ops_alert",
      data: {
        kind: "intake_received",
        businessName: "Lakeshore Roofing",
        trade: "Roofing",
        city: "Holland",
        state: "MI",
        link: "https://customerready.app/ops/intake",
        receivedAt: NOW,
      },
    });
    expect(logs).toEqual([]);
  });

  it("carries no phone number, email, owner name or license number, in the data or the rendered mail", async () => {
    const { deps, sent } = harness();
    await submitIntake(roofingForm(), { store: filesIntakeStore(() => dir), throttle: allow, client: "x", notify: (r) => alertIntakeReceived(r, deps) });
    const { subject, text } = renderMail(sent[0]!);
    const all = `${JSON.stringify(sent[0])}\n${subject}\n${text}`;
    for (const secret of ["616-555-0199", "6165550199", "sam@example.com", "Sam Ortiz", "2102000123", "gutters"]) {
      expect(all, secret).not.toContain(secret);
    }
  });

  it("a failed send is logged by class only and the request is still stored and answered sent", async () => {
    const { deps, sent, logs } = harness({
      sender: () => ({
        async send() {
          throw Object.assign(new Error("smtp said no to Lakeshore Roofing"), { name: "EmailError", kind: "upstream" });
        },
      }),
    });
    const result = await submitIntake(roofingForm(), {
      store: filesIntakeStore(() => dir),
      throttle: allow,
      client: "x",
      notify: (r) => alertIntakeReceived(r, deps),
    });
    expect(result).toEqual({ status: "sent" });
    expect(readdirSync(dir)).toHaveLength(1);
    expect(sent).toEqual([]);
    expect(logs).toEqual(["[intake] new request alert send failed: EmailError.upstream"]);
  });

  it("no inbox or no sender: nothing sends, one line is logged, the request stands", async () => {
    const noInbox = harness({ env: { CONTROL_DOMAIN: "customerready.app" } });
    const record = { ...roofingRecord(), submittedAt: NOW.toISOString() };
    expect(await alertIntakeReceived(record, noInbox.deps)).toEqual({ status: "no_recipient" });
    expect(noInbox.logs).toEqual(["[intake] new request alert not sent: OPS_ALERT_TO is not set"]);
    const noSender = harness({ sender: () => null });
    expect(await alertIntakeReceived(record, noSender.deps)).toEqual({ status: "no_sender" });
    expect(noSender.logs).toEqual(["[intake] new request alert not sent: no transactional sender"]);
  });

  it("a notify that throws never undoes the store", async () => {
    const result = await submitIntake(roofingForm(), {
      store: filesIntakeStore(() => dir),
      throttle: allow,
      client: "x",
      notify: async () => {
        throw new Error("boom");
      },
    });
    expect(result).toEqual({ status: "sent" });
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("the honeypot, an invalid form and a throttled one send nothing", async () => {
    const { deps, sent } = harness();
    const notify = (r: Parameters<typeof alertIntakeReceived>[0]) => alertIntakeReceived(r, deps);
    const store = filesIntakeStore(() => dir);
    await submitIntake(roofingForm({ fax_number: "x" }), { store, throttle: allow, client: "x", notify });
    await submitIntake(roofingForm({ businessName: "" }), { store, throttle: allow, client: "x", notify });
    await submitIntake(roofingForm(), { store, throttle: async (): Promise<ThrottleVerdict> => ({ ok: false, reason: "rate_limited" }), client: "x", notify });
    expect(sent).toEqual([]);
  });

  it("a name with a line break or an @ is sent as one plain line, never refused for it", async () => {
    const { deps, sent } = harness();
    const record = { ...roofingRecord(), businessName: "Alpha\r\nBcc: x@y.example", submittedAt: NOW.toISOString() };
    expect(await alertIntakeReceived(record, deps)).toEqual({ status: "sent" });
    expect((sent[0]!.data as { businessName: string }).businessName).toBe("Alpha Bcc: x at y.example");
    const linked = { ...roofingRecord(), businessName: "Alpha https://evil.example", city: "Holland", submittedAt: NOW.toISOString() };
    expect(await alertIntakeReceived(linked, deps)).toEqual({ status: "sent" });
    expect((sent[1]!.data as { businessName: string }).businessName).toBe("Alpha https evil.example");
  });

  it("the link is built from CONTROL_DOMAIN, with the product domain as the fallback", () => {
    expect(intakeListLink({ CONTROL_DOMAIN: "control.example" })).toBe("https://control.example/ops/intake");
    expect(intakeListLink({})).toBe("https://customerready.app/ops/intake");
  });
});

/** Issue #240: the Other business alert, sent instead of the one above, in the words Brendan approved 2026-11-24. */
describe("the Other business request alert", () => {
  const AT = new Date("2026-11-25T02:41:00.000Z");
  const otherRecord = (over: Record<string, unknown> = {}) => ({ ...roofingRecord(), businessName: "Lakeshore Pets", trade: "other: Dog grooming" as const, submittedAt: AT.toISOString(), ...over });
  const body = (place: string) =>
    [
      'A business picked "Other business" on the start form.',
      "",
      "Business: Lakeshore Pets",
      `City and state: ${place}`,
      "Received: Nov 24, 2026, 9:41 PM EST",
      "Type: Other business: manual review",
      "",
      "Read the request, then choose Accept or Decline:",
      "https://customerready.app/ops/requests",
    ].join("\n");

  it("a stored Other request sends exactly one alert, this one, with the exact subject and body and none of the sender's details", async () => {
    const { deps, sent, logs } = harness();
    const description = "TEST call Jim 616-555-0100 or jim@example.com, dog grooming and boarding for the whole county";
    const result = await submitIntake(roofingForm({ businessName: "Lakeshore Pets", trade: "other", tradeDescription: description, license: "2102000123" }), {
      store: filesIntakeStore(() => dir),
      throttle: allow,
      client: "x",
      now: AT,
      notify: (r) => alertIntakeReceived(r, deps),
    });
    expect(result).toEqual({ status: "sent" });
    expect(readdirSync(dir)).toHaveLength(1);
    // The harness sender runs the real validator. toEqual on the list: never both alerts.
    expect(sent).toEqual([
      {
        to: ENV.OPS_ALERT_TO,
        template: "ops_alert",
        data: { kind: "other_request_received", businessName: "Lakeshore Pets", city: "Holland", state: "MI", link: "https://customerready.app/ops/requests", receivedAt: AT },
      },
    ]);
    expect(logs).toEqual([]);
    const { subject, text } = renderMail(sent[0]!);
    expect(subject).toBe("CustomerReady: Other business request from Lakeshore Pets");
    expect(text).toBe(body("Holland, MI"));
    const all = `${JSON.stringify(sent[0])}\n${subject}\n${text}`;
    for (const secret of ["616-555-0100", "Jim", "jim@", "grooming", "county", "616-555-0199", "6165550199", "sam@example.com", "Sam Ortiz", "2102000123", "gutters"]) {
      expect(all, secret).not.toContain(secret);
    }
  });

  it("no state: the city alone, no dangling comma", async () => {
    const { deps, sent } = harness();
    expect(await alertIntakeReceived(otherRecord({ state: null }), deps)).toEqual({ status: "sent" });
    expect(renderMail(sent[0]!).text).toBe(body("Holland"));
  });

  it("reads the stored request time in Eastern, summer and winter, and the send clock when it is not a time", async () => {
    const { deps, sent } = harness();
    await alertIntakeReceived(otherRecord({ submittedAt: "2026-07-04T03:05:00.000Z" }), deps);
    await alertIntakeReceived(otherRecord({ submittedAt: "" }), deps);
    expect(sent.map((m) => renderMail(m).text.split("\n")[4])).toEqual(["Received: Jul 3, 2026, 11:05 PM EDT", "Received: Oct 18, 2026, 10:05 AM EDT"]);
  });

  it("a line break, an @ or a link in the name is sent as one plain line", async () => {
    const { deps, sent } = harness();
    expect(await alertIntakeReceived(otherRecord({ businessName: "Alpha\r\nBcc: x@y.example https://evil.example" }), deps)).toEqual({ status: "sent" });
    expect(renderMail(sent[0]!).subject).toBe("CustomerReady: Other business request from Alpha Bcc: x at y.example https evil.example");
  });

  it("no inbox, no sender, a failed send: each is its own outcome, logged by class only, and nothing throws", async () => {
    const noInbox = harness({ env: { CONTROL_DOMAIN: "customerready.app" } });
    expect(await alertIntakeReceived(otherRecord(), noInbox.deps)).toEqual({ status: "no_recipient" });
    expect(noInbox.logs).toEqual(["[intake] new request alert not sent: OPS_ALERT_TO is not set"]);
    const noSender = harness({ sender: () => null });
    expect(await alertIntakeReceived(otherRecord(), noSender.deps)).toEqual({ status: "no_sender" });
    expect(noSender.logs).toEqual(["[intake] new request alert not sent: no transactional sender"]);
    const failed = harness({
      sender: () => ({
        async send() {
          throw Object.assign(new Error("smtp said no to Lakeshore Pets"), { name: "EmailError", kind: "upstream" });
        },
      }),
    });
    expect(await alertIntakeReceived(otherRecord(), failed.deps)).toEqual({ status: "send_failed", error: "EmailError.upstream" });
    expect(failed.logs).toEqual(["[intake] new request alert send failed: EmailError.upstream"]);
    expect([...noInbox.sent, ...noSender.sent, ...failed.sent]).toEqual([]);
  });

  it("a roofing request keeps the generic alert, byte for byte", async () => {
    const { deps, sent } = harness();
    await alertIntakeReceived({ ...roofingRecord(), submittedAt: AT.toISOString() }, deps);
    expect(sent).toHaveLength(1);
    expect(renderMail(sent[0]!)).toEqual({
      subject: "CustomerReady: new start form request from Lakeshore Roofing",
      text: [
        "A business sent the start form. The request is saved.",
        "",
        "Business: Lakeshore Roofing",
        "Trade: Roofing",
        "Where: Holland, MI",
        "Received at 2026-10-18T14:05:00.000Z.",
        "",
        "Read it and reply from the intake list: https://customerready.app/ops/intake",
        "",
        "This email leaves out the phone number, email address and license number. They are in the intake list.",
      ].join("\n"),
    });
  });

  it("the link is built from CONTROL_DOMAIN, with the product domain as the fallback", () => {
    expect(requestsInboxLink({ CONTROL_DOMAIN: "control.example" })).toBe("https://control.example/ops/requests");
    expect(requestsInboxLink({})).toBe("https://customerready.app/ops/requests");
  });
});

function roofingRecord() {
  return {
    businessName: "Lakeshore Roofing",
    trade: "roofing" as const,
    website: null,
    ownerName: "Sam Ortiz",
    email: "sam@example.com",
    phone: "6165550199",
    acceptsTexts: false,
    city: "Holland",
    state: "MI" as const,
    towns: [] as string[],
    services: ["Roof replacement"],
    hours: null,
    emergency: null,
    license: "2102000123",
    street: "412 Lake St",
    notes: null,
    consentEmail: true as const,
  };
}
