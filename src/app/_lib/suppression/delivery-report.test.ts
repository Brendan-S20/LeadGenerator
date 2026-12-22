import { describe, expect, it } from "vitest";
import { recordDeliveryFailures } from "./intake";
import { MAX_ID_LOOKUPS, readDeliveryReport } from "./delivery-report";

const NOW = new Date("2026-12-20T15:00:00.000Z");
const MID = "abc123.owner-customer@mail.example.test";
const sentTo = (to: string) => (id: string) => (id === MID ? to : null);

const original = (to: string) =>
  [`Content-Type: message/rfc822`, ``, `From: Lakeside Roofing <hello@mail.example.test>`, `To: ${to}`, `Message-ID: <${MID}>`, `Subject: A quick favor`, ``, `body`].join("\r\n");

const dsn = (opts: { recipient: string; action?: string; status?: string; to?: string; extra?: string }) =>
  [
    `From: MAILER-DAEMON@mx.example.test`,
    `Content-Type: multipart/report; report-type=delivery-status; boundary="B1"`,
    ``,
    `--B1`,
    `Content-Type: text/plain`,
    ``,
    `Delivery failed.`,
    `--B1`,
    `Content-Type: message/delivery-status`,
    ``,
    `Reporting-MTA: dns; mx.example.test`,
    ``,
    `Final-Recipient: rfc822; ${opts.recipient}`,
    `Action: ${opts.action ?? "failed"}`,
    `Status: ${opts.status ?? "5.1.1"}`,
    ...(opts.extra ? [``, opts.extra] : []),
    ``,
    `--B1`,
    original(opts.to ?? opts.recipient),
    `--B1--`,
    ``,
  ].join("\r\n");

const arf = (opts: { type?: string; rcpt?: string; to?: string }) =>
  [
    `Content-Type: multipart/report; report-type=feedback-report; boundary="F1"`,
    ``,
    `--F1`,
    `Content-Type: text/plain`,
    ``,
    `This is an abuse report.`,
    `--F1`,
    `Content-Type: message/feedback-report`,
    ``,
    `Feedback-Type: ${opts.type ?? "abuse"}`,
    `User-Agent: test/1.0`,
    ...(opts.rcpt ? [`Original-Rcpt-To: ${opts.rcpt}`] : []),
    ``,
    `--F1`,
    original(opts.to ?? "ann@example.com"),
    `--F1--`,
    ``,
  ].join("\r\n");

const deps = (to: string) => ({ sentTo: sentTo(to), now: () => NOW });

describe("readDeliveryReport (#65)", () => {
  it("reads a 5.1.x failure for the address we mailed as a hard bounce", async () => {
    const r = await readDeliveryReport(dsn({ recipient: "Ann@Example.com" }), deps("ann@example.com"));
    expect(r).toEqual({ kind: "events", events: [{ kind: "hard_bounce", email: "ann@example.com", occurredAt: NOW.toISOString(), provider: "dsn" }] });
  });

  it("records nothing for a full mailbox, a policy refusal, a deferral or a delay", async () => {
    for (const status of ["5.2.2", "5.7.1", "5.3.4", "4.1.1", "5.0.0"]) {
      expect(await readDeliveryReport(dsn({ recipient: "ann@example.com", status }), deps("ann@example.com"))).toEqual({ kind: "ignored", why: "nothing_recordable" });
    }
    expect(await readDeliveryReport(dsn({ recipient: "ann@example.com", action: "delayed" }), deps("ann@example.com"))).toEqual({ kind: "ignored", why: "nothing_recordable" });
  });

  it("ignores a report that quotes no message of ours", async () => {
    expect(await readDeliveryReport(dsn({ recipient: "ann@example.com" }), { sentTo: () => null, now: () => NOW })).toEqual({ kind: "ignored", why: "unverified" });
    const noQuote = dsn({ recipient: "ann@example.com" }).replace(/--B1\r\nContent-Type: message\/rfc822[\s\S]*?--B1--/, "--B1--");
    expect(await readDeliveryReport(noQuote, deps("ann@example.com"))).toEqual({ kind: "ignored", why: "unverified" });
  });

  it("a forged report naming another address than the one we mailed yields nothing for it", async () => {
    const forged = dsn({ recipient: "victim@example.com", to: "ann@example.com" });
    expect(await readDeliveryReport(forged, deps("ann@example.com"))).toEqual({ kind: "ignored", why: "nothing_recordable" });
  });

  it("with two failed recipients, keeps only the one our message went to", async () => {
    const two = dsn({ recipient: "ann@example.com", extra: `Final-Recipient: rfc822; other@example.com\r\nAction: failed\r\nStatus: 5.1.1` });
    const r = await readDeliveryReport(two, deps("ann@example.com"));
    expect(r.kind === "events" && r.events.map((e) => e.email)).toEqual(["ann@example.com"]);
  });

  it("reads an abuse report as a complaint, from Original-Rcpt-To or the quoted To", async () => {
    const a = await readDeliveryReport(arf({ rcpt: "ann@example.com" }), deps("ann@example.com"));
    expect(a).toEqual({ kind: "events", events: [{ kind: "complaint", email: "ann@example.com", occurredAt: NOW.toISOString(), provider: "arf" }] });
    const b = await readDeliveryReport(arf({}), deps("ann@example.com"));
    expect(b.kind).toBe("events");
  });

  it("does not treat not-spam or opt-out reports as complaints", async () => {
    for (const type of ["not-spam", "opt-out", "virus", "other"]) {
      expect(await readDeliveryReport(arf({ type, rcpt: "ann@example.com" }), deps("ann@example.com"))).toEqual({ kind: "ignored", why: "nothing_recordable" });
    }
  });

  it("ignores ordinary mail, other report types and oversized input", async () => {
    expect(await readDeliveryReport("Subject: hi\r\n\r\nhello", deps("ann@example.com"))).toEqual({ kind: "ignored", why: "not_a_report" });
    expect(await readDeliveryReport(`Content-Type: multipart/report; report-type=disposition-notification; boundary=X\r\n\r\n--X--`, deps("a@b.co"))).toEqual({ kind: "ignored", why: "not_a_report" });
    expect(await readDeliveryReport("x".repeat(300 * 1024), deps("a@b.co"))).toEqual({ kind: "ignored", why: "too_large" });
  });

  it("its events go straight into the existing intake and suppress the address", async () => {
    const written: unknown[] = [];
    const r = await readDeliveryReport(dsn({ recipient: "ann@example.com" }), deps("ann@example.com"));
    if (r.kind !== "events") throw new Error("no events");
    const out = await recordDeliveryFailures(r.events, { append: async (i) => void written.push(i), isSuppressed: async () => false, now: () => NOW });
    expect(out).toEqual({ recorded: 1, already: 0, rejected: 0, failed: 1 - 1 });
    expect(written).toHaveLength(1);
  });
});

describe("Message-ID lookups are capped (#894 follow-up)", () => {
  const stuffed = (ids: readonly string[]) =>
    [
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b"',
      "",
      ...ids.flatMap((id) => ["--b", "Content-Type: text/rfc822-headers", "", `Message-ID: <${id}>`]),
      "--b--",
    ].join("\n");
  const count = async (raw: string) => {
    let lookups = 0;
    const result = await readDeliveryReport(raw, { sentTo: () => (lookups++, null), now: () => NOW });
    return { lookups, result };
  };

  it("stops at the cap however many ids a report quotes", async () => {
    const { lookups, result } = await count(stuffed(Array.from({ length: 3000 }, (_, i) => `id${i}@x.test`)));
    expect(lookups).toBe(MAX_ID_LOOKUPS);
    expect(result).toEqual({ kind: "ignored", why: "unverified" });
  });

  it("looks a repeated id up once", async () => {
    expect((await count(stuffed(Array.from({ length: 50 }, () => MID)))).lookups).toBe(1);
  });
});
