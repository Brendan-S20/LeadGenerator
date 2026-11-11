import { afterEach, describe, expect, it } from "vitest";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { OPS_ALERT_MAX_ROWS, type EmailMessage } from "@/lib/providers/email";
import type { Db } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { cronAuthorized, runTakedownOverdueAlert, runUnnotifiedAlert, statusOf, takedownOverdueStatusOf, unnotifiedAlertReadiness, type UnnotifiedAlertDeps } from "./unnotified-alert";
import type { TakedownRequestRow } from "@/lib/providers/db";
import { loadUnnotifiedForOps, perSlugUnnotifiedReader, postgresUnnotifiedReader, unnotifiedCutoff, type UnnotifiedRow } from "./unnotified";

/**
 * B3, the 6-hourly unnotified check (INV-8 amendment 2026-09-27c, O1 to O6).
 * The bearer check fails closed; one `ops_alert`, only when rows exist, built
 * by the provider's `buildOpsAlert` and passing the provider's own validator
 * (so O1 and O2 hold for what this sends); nothing written; every failure
 * logged by class and answered as a failed run (O5). These are gate tests and
 * do not get skipped.
 */

const NOW = new Date("2026-09-27T18:00:00.000Z");
const ENV = { OPS_ALERT_TO: "alerts@thenorth.example", CRON_SECRET: "s".repeat(32) };

const late = (id: string, slug: string, performedAt: string): UnnotifiedRow => ({ id, slug, actionClass: "site_photos", performedAt });
const ROWS = [
  late("11111111-1111-4111-8111-111111111111", "alpha-roofing", "2026-09-25T08:00:00.000Z"),
  late("22222222-2222-4222-8222-222222222222", "beta-hvac", "2026-09-26T01:00:00.000Z"),
];

function harness(over: Partial<UnnotifiedAlertDeps> = {}, rows: readonly UnnotifiedRow[] = ROWS) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const reads: string[] = [];
  const deps: UnnotifiedAlertDeps = {
    env: ENV,
    now: () => NOW,
    read: async (before) => {
      reads.push(before);
      return rows;
    },
    // The provider's own gate, so what passes here is what SMTP would deliver.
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
  return { deps, sent, logs, reads };
}

afterEach(() => setStoreDbForTests(null));

describe("cronAuthorized: Bearer CRON_SECRET, failing closed", () => {
  const SECRET = ENV.CRON_SECRET;
  it("only the exact bearer value passes", () => {
    expect(cronAuthorized(`Bearer ${SECRET}`, ENV)).toBe(true);
    for (const header of [null, "", SECRET, `bearer ${SECRET}`, `Bearer ${SECRET} `, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, "Basic abc"]) {
      expect(cronAuthorized(header, ENV), String(header)).toBe(false);
    }
  });

  it("CRON_SECRET unset or blank refuses everything, including a header naming the empty or literal value", () => {
    for (const env of [{}, { CRON_SECRET: "" }, { CRON_SECRET: "   " }]) {
      for (const header of [null, "Bearer ", "Bearer", "Bearer undefined", "Bearer    "]) {
        expect(cronAuthorized(header, env), `${JSON.stringify(env)} ${String(header)}`).toBe(false);
      }
    }
  });
});

describe("runUnnotifiedAlert", () => {
  it("reads rows older than 36 hours and sends one ops_alert to OPS_ALERT_TO, identifiers only, writing nothing", async () => {
    const h = harness();
    const outcome = await runUnnotifiedAlert(h.deps);
    expect(outcome).toEqual({ status: "sent", count: 2 });
    expect(statusOf(outcome)).toBe(200);
    expect(h.reads).toEqual([unnotifiedCutoff(NOW)]);
    expect(h.reads[0]).toBe("2026-09-26T06:00:00.000Z");
    expect(h.sent).toHaveLength(1);
    const [message] = h.sent;
    expect(message).toMatchObject({ to: ENV.OPS_ALERT_TO, template: "ops_alert" });
    expect(message && "replyTo" in message).toBe(false);
    const data = (message as Extract<EmailMessage, { template: "ops_alert" }>).data;
    expect(data).toEqual({
      kind: "action_log_unnotified",
      thresholdHours: 36,
      checkedAt: NOW,
      count: 2,
      oldestAgeHours: 58,
      rows: ROWS.map((r) => ({ actionId: r.id, slug: r.slug, actionClass: r.actionClass, performedAt: new Date(r.performedAt) })),
    });
    expect(h.logs).toEqual([]);
  });

  it("no late rows: no email, nothing logged", async () => {
    const h = harness({}, []);
    expect(await runUnnotifiedAlert(h.deps)).toEqual({ status: "none_late" });
    expect(h.sent).toEqual([]);
    expect(h.logs).toEqual([]);
  });

  it("O5: a failed check, an unset OPS_ALERT_TO, no sender, and a failed send each log one class-only line and fail the run", async () => {
    const failedRead = harness({ read: async () => Promise.reject(Object.assign(new Error("select failed for owner@x.example"), { name: "DbError", kind: "upstream" })) });
    const a = await runUnnotifiedAlert(failedRead.deps);
    expect(a).toEqual({ status: "check_failed", error: "DbError.upstream" });
    expect(statusOf(a)).toBe(500);
    expect(failedRead.logs).toEqual(["[cron] unnotified check failed: DbError.upstream"]);

    const noTo = harness({ env: { CRON_SECRET: ENV.CRON_SECRET } });
    expect(await runUnnotifiedAlert(noTo.deps)).toEqual({ status: "no_recipient", count: 2 });
    expect(noTo.sent).toEqual([]);
    expect(noTo.logs).toHaveLength(1);

    const noSender = harness({ sender: () => null });
    expect(await runUnnotifiedAlert(noSender.deps)).toEqual({ status: "no_sender", count: 2 });
    expect(noSender.logs).toHaveLength(1);

    const failing = harness({ sender: () => ({ send: async () => Promise.reject(Object.assign(new Error("535 auth owner@x.example"), { name: "EmailError", kind: "unauthorized" })) }) });
    const d = await runUnnotifiedAlert(failing.deps);
    expect(d).toEqual({ status: "send_failed", count: 2, error: "EmailError.unauthorized" });
    expect(statusOf(d)).toBe(500);
    for (const line of [...failedRead.logs, ...noTo.logs, ...noSender.logs, ...failing.logs]) {
      expect(line).not.toContain("@");
      expect(line).not.toMatch(/alpha-roofing|beta-hvac/);
    }
  });

  it("more rows than one alert lists: the count says all of them, the list is capped", async () => {
    const many = Array.from({ length: 205 }, (_, i) =>
      late(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, "alpha-roofing", new Date(Date.parse("2026-09-24T00:00:00.000Z") + i * 60_000).toISOString()),
    );
    const h = harness({}, many);
    expect(await runUnnotifiedAlert(h.deps)).toEqual({ status: "sent", count: 205 });
    const data = (h.sent[0] as Extract<EmailMessage, { template: "ops_alert" }>).data;
    expect(data.kind).toBe("action_log_unnotified");
    expect(data.kind === "action_log_unnotified" ? data.count : null).toBe(205);
    expect(data.kind === "action_log_unnotified" ? data.rows : []).toHaveLength(200);
  });

  it("readiness names what is missing for the dashboard", () => {
    expect(unnotifiedAlertReadiness(ENV, () => ({}))).toEqual({ recipient: true, sender: true, cronSecret: true });
    expect(unnotifiedAlertReadiness({}, () => null)).toEqual({ recipient: false, sender: false, cronSecret: false });
  });
});

describe("the loader", () => {
  it("postgres calls the fenced listForOps with exactly unnotified: true and the 36-hour cutoff, and maps the O2 fields", async () => {
    const calls: unknown[] = [];
    setStoreDbForTests({
      sitePhotoActions: {
        listForOps: async (filter: unknown) => {
          calls.push(filter);
          return [{ id: ROWS[0]?.id, slug: "alpha-roofing", class: "site_photos", performedAt: "2026-09-25T08:00:00.000Z" }];
        },
      },
    } as unknown as Db);
    const check = await loadUnnotifiedForOps(NOW, postgresUnnotifiedReader());
    expect(calls).toEqual([{ unnotified: true, performedBefore: "2026-09-26T06:00:00.000Z" }]);
    expect(check).toEqual({ ok: true, rows: [ROWS[0]] });
  });

  it("per-slug: notified and recent rows are left out; a slug that cannot be read fails the check rather than hiding its rows", async () => {
    const row = (id: string, performedAt: string, notifiedAt: string | null) => ({
      id,
      tenantId: "t",
      slug: "alpha-roofing",
      consentGrantId: "g",
      class: "site_photos" as const,
      action: "site_photos.promote",
      target: null,
      payload: {},
      performedAt,
      notifiedAt,
    });
    const read = perSlugUnnotifiedReader(
      async () => ["alpha-roofing"],
      async () => [row("a", "2026-09-25T00:00:00.000Z", null), row("b", "2026-09-25T00:00:00.000Z", "2026-09-25T01:00:00.000Z"), row("c", "2026-09-27T10:00:00.000Z", null)],
    );
    expect(await loadUnnotifiedForOps(NOW, read)).toEqual({ ok: true, rows: [{ id: "a", slug: "alpha-roofing", actionClass: "site_photos", performedAt: "2026-09-25T00:00:00.000Z" }] });
    const broken = perSlugUnnotifiedReader(async () => ["alpha-roofing"], async () => Promise.reject(new TypeError("boom")));
    expect(await loadUnnotifiedForOps(NOW, broken)).toEqual({ ok: false, error: "TypeError" });
  });
});

describe("runTakedownOverdueAlert (issue #41, the 1 business day deadline)", () => {
  // NOW is Sunday 2026-09-27 18:00Z. Friday 08:00Z is due Monday, so it is open; the Wednesday one is overdue.
  const request = (id: string, slug: string, receivedAt: string, resolvedAt: string | null = null): TakedownRequestRow => ({
    id,
    slug,
    requesterName: "Pat",
    requesterEmail: "pat@alpha.example",
    relationship: "owner",
    message: "please",
    receivedAt,
    resolvedAt,
    resolvedBy: resolvedAt ? "operator:op_1" : null,
    resolution: resolvedAt ? "taken_offline" : null,
  });
  const TAKEDOWNS = [
    request("a", "alpha-roofing", "2026-09-23T10:00:00.000Z"),
    request("b", "beta-hvac", "2026-09-25T08:00:00.000Z"),
    request("c", "gamma-paint", "2026-09-21T10:00:00.000Z", "2026-09-22T10:00:00.000Z"),
    request("d", "delta-roofing", "2026-09-24T09:00:00.000Z"),
  ];

  it("sends one ops_alert to OPS_ALERT_TO for the open requests past their deadline, oldest first, identifiers and times only, writing nothing", async () => {
    const { deps, sent, logs } = harness({ readTakedowns: async () => TAKEDOWNS });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "sent", count: 2 });
    expect(logs).toEqual([]);
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(ENV.OPS_ALERT_TO);
    expect(message.template).toBe("ops_alert");
    expect(message.data).toEqual({
      kind: "takedown_overdue",
      checkedAt: NOW,
      count: 2,
      rows: [
        { slug: "alpha-roofing", receivedAt: new Date("2026-09-23T10:00:00.000Z"), dueAt: new Date("2026-09-24T10:00:00.000Z") },
        { slug: "delta-roofing", receivedAt: new Date("2026-09-24T09:00:00.000Z"), dueAt: new Date("2026-09-25T09:00:00.000Z") },
      ],
    });
    expect(JSON.stringify(message)).not.toMatch(/pat@|Pat|please/);
    expect(takedownOverdueStatusOf({ status: "sent", count: 2 })).toBe(200);
  });

  it("nothing overdue (open within the deadline, or resolved): no email, nothing logged, a 200", async () => {
    const { deps, sent, logs } = harness({ readTakedowns: async () => [TAKEDOWNS[1]!, TAKEDOWNS[2]!] });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "none_late" });
    expect(sent).toEqual([]);
    expect(logs).toEqual([]);
    expect(takedownOverdueStatusOf({ status: "none_late" })).toBe(200);
    const empty = harness({ readTakedowns: async () => [] });
    expect(await runTakedownOverdueAlert(empty.deps)).toEqual({ status: "none_late" });
  });

  it("O5: a failed read, an unset OPS_ALERT_TO, no sender, and a failed send each log one class-only line and fail the run", async () => {
    const failed = harness({ readTakedowns: async () => Promise.reject(new TypeError("down: pat@alpha.example")) });
    expect(await runTakedownOverdueAlert(failed.deps)).toEqual({ status: "check_failed", error: "TypeError" });
    expect(failed.logs).toEqual(["[cron] take-down check failed: TypeError"]);

    const noRecipient = harness({ readTakedowns: async () => TAKEDOWNS, env: { CRON_SECRET: ENV.CRON_SECRET } });
    expect(await runTakedownOverdueAlert(noRecipient.deps)).toEqual({ status: "no_recipient", count: 2 });
    expect(noRecipient.logs).toEqual(["[cron] take-down alert not sent: OPS_ALERT_TO is not set (2 overdue)"]);

    const noSender = harness({ readTakedowns: async () => TAKEDOWNS, sender: () => null });
    expect(await runTakedownOverdueAlert(noSender.deps)).toEqual({ status: "no_sender", count: 2 });
    expect(noSender.logs).toEqual(["[cron] take-down alert not sent: no transactional sender (2 overdue)"]);

    const sendFailed = harness({
      readTakedowns: async () => TAKEDOWNS,
      sender: () => ({
        async send() {
          throw Object.assign(new Error("smtp 550 pat@alpha.example"), { name: "EmailError", kind: "upstream" });
        },
      }),
    });
    expect(await runTakedownOverdueAlert(sendFailed.deps)).toEqual({ status: "send_failed", count: 2, error: "EmailError.upstream" });
    expect(sendFailed.logs).toEqual(["[cron] take-down alert send failed: EmailError.upstream (2 overdue)"]);
    for (const outcome of [failed, noRecipient, noSender, sendFailed]) expect(outcome.sent).toEqual([]);
    expect(takedownOverdueStatusOf({ status: "check_failed", error: "TypeError" })).toBe(500);
  });

  it("more overdue requests than one alert lists: the count says all of them, the list is capped and passes the provider's gate", async () => {
    const total = OPS_ALERT_MAX_ROWS + 5;
    const many = Array.from({ length: total }, (_, i) => request(`r${i}`, `tenant-${i}`, "2026-09-21T10:00:00.000Z"));
    const { deps, sent } = harness({ readTakedowns: async () => many });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "sent", count: total });
    const data = sent[0]!.data as { count: number; rows: readonly unknown[] };
    expect(data.count).toBe(total);
    expect(data.rows.length).toBe(OPS_ALERT_MAX_ROWS);
  });
});
