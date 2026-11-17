import { afterEach, describe, expect, it } from "vitest";
import { sendProblemOf } from "@/lib/providers/email/validate";
import { OPS_ALERT_MAX_ROWS, type EmailMessage } from "@/lib/providers/email";
import type { Db } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import {
  cronAuthorized,
  runTakedownOverdueAlert,
  runUnnotifiedAlert,
  statusOf,
  TAKEDOWN_ALERT_INTERVAL_HOURS,
  takedownAlertWindow,
  takedownOverdueStatusOf,
  takedownsToAlert,
  unnotifiedAlertReadiness,
  type UnnotifiedAlertDeps,
} from "./unnotified-alert";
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

describe("runTakedownOverdueAlert (issue #41, the 1 business day deadline, once per request)", () => {
  // The cron fires on the 6-hour UTC grid. A deadline is the end of an Eastern business day (#250),
  // 11:59:59.999 PM EDT, which is 03:59:59.999Z, so the 06:00Z run alerts it. This run is the
  // Thursday 06:00Z one, 3 minutes late; its window is the deadlines in [00:00Z, 06:00Z) that
  // Thursday 2026-09-24, which holds the end of Wednesday Sep 23 ET.
  const RUN = new Date("2026-09-24T06:03:00.000Z");
  const request = (id: string, slug: string, receivedAt: string, resolvedAt: string | null = null): TakedownRequestRow => ({
    id,
    scope: "site",
    target: null,
    mediaId: null,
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
    // Received Tuesday 12:30 PM and 10 AM ET: due by the end of Wednesday ET, both in this run's window.
    request("d", "delta-roofing", "2026-09-22T16:30:00.000Z"),
    request("a", "alpha-roofing", "2026-09-22T14:00:00.000Z"),
    // Received Wednesday 4 AM ET: due by the end of Thursday ET, still open, not overdue.
    request("b", "beta-hvac", "2026-09-23T08:00:00.000Z"),
    // Resolved: never alerted.
    request("c", "gamma-paint", "2026-09-21T10:00:00.000Z", "2026-09-22T10:00:00.000Z"),
    // Received Monday: due by the end of Tuesday ET, alerted by the Wednesday 06:00Z run; not this run's.
    request("e", "epsilon-electric", "2026-09-21T10:00:00.000Z"),
  ];
  const at = (iso: string) => ({ now: () => new Date(iso) });

  it("sends one ops_alert to OPS_ALERT_TO for the requests whose deadline fell in this run's window, oldest first, identifiers and times only, writing nothing", async () => {
    const { deps, sent, logs } = harness({ readTakedowns: async () => TAKEDOWNS, ...at(RUN.toISOString()) });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "sent", count: 2 });
    expect(logs).toEqual([]);
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(ENV.OPS_ALERT_TO);
    expect(message.template).toBe("ops_alert");
    expect(message.data).toEqual({
      kind: "takedown_overdue",
      checkedAt: RUN,
      count: 2,
      rows: [
        { slug: "alpha-roofing", receivedAt: new Date("2026-09-22T14:00:00.000Z"), dueAt: new Date("2026-09-24T03:59:59.999Z") },
        { slug: "delta-roofing", receivedAt: new Date("2026-09-22T16:30:00.000Z"), dueAt: new Date("2026-09-24T03:59:59.999Z") },
      ],
    });
    expect(JSON.stringify(message)).not.toMatch(/pat@|Pat|please|epsilon/);
    expect(takedownOverdueStatusOf({ status: "sent", count: 2 })).toBe(200);
  });

  it("the window is the interval before the run's slot on the UTC grid, whatever the run's own minute", () => {
    expect(TAKEDOWN_ALERT_INTERVAL_HOURS).toBe(6);
    const window = { from: new Date("2026-09-24T12:00:00.000Z"), to: new Date("2026-09-24T18:00:00.000Z") };
    for (const iso of ["2026-09-24T18:00:00.000Z", "2026-09-24T18:03:00.000Z", "2026-09-24T18:59:59.999Z", "2026-09-24T23:59:59.999Z"]) {
      expect(takedownAlertWindow(new Date(iso)), iso).toEqual(window);
    }
    expect(takedownAlertWindow(new Date("2026-09-25T00:00:00.000Z"))).toEqual({ from: window.to, to: new Date("2026-09-25T00:00:00.000Z") });
    // An Eastern end-of-day deadline belongs to exactly one window: the 06:00Z run's, in EDT and in EST.
    const edt = [request("x", "edt", "2026-09-23T18:00:00.000Z")]; // Wednesday 2 PM EDT, due 2026-09-25T03:59:59.999Z
    expect(takedownsToAlert(edt, new Date("2026-09-25T00:03:00.000Z"))).toEqual([]);
    expect(takedownsToAlert(edt, new Date("2026-09-25T06:03:00.000Z"))).toEqual(edt);
    expect(takedownsToAlert(edt, new Date("2026-09-25T12:03:00.000Z"))).toEqual([]);
    const est = [request("y", "est", "2026-11-10T20:00:00.000Z")]; // Tuesday 3 PM EST, due 2026-11-12T04:59:59.999Z
    expect(takedownsToAlert(est, new Date("2026-11-12T00:03:00.000Z"))).toEqual([]);
    expect(takedownsToAlert(est, new Date("2026-11-12T06:03:00.000Z"))).toEqual(est);
    expect(takedownsToAlert(est, new Date("2026-11-12T12:03:00.000Z"))).toEqual([]);
  });

  it("two consecutive runs send exactly one email for the same overdue request; a request newly overdue by a later run sends another, listing only it", async () => {
    const sameRequest = [TAKEDOWNS[1]!];
    const first = harness({ readTakedowns: async () => sameRequest, ...at("2026-09-24T06:03:00.000Z") });
    expect(await runTakedownOverdueAlert(first.deps)).toEqual({ status: "sent", count: 1 });
    expect(first.sent).toHaveLength(1);

    const second = harness({ readTakedowns: async () => sameRequest, ...at("2026-09-24T12:01:00.000Z") });
    expect(await runTakedownOverdueAlert(second.deps)).toEqual({ status: "none_late" });
    expect(second.sent).toEqual([]);
    expect(second.logs).toEqual([]);

    // Received Wednesday 11 AM ET, due by the end of Thursday ET (2026-09-25T03:59:59.999Z): overdue and in the window at the Friday 06:00Z run.
    const newer = request("f", "zeta-plumbing", "2026-09-23T15:00:00.000Z");
    const before = harness({ readTakedowns: async () => [...sameRequest, newer], ...at("2026-09-25T00:01:00.000Z") });
    expect(await runTakedownOverdueAlert(before.deps)).toEqual({ status: "none_late" });
    const third = harness({ readTakedowns: async () => [...sameRequest, newer], ...at("2026-09-25T06:02:00.000Z") });
    expect(await runTakedownOverdueAlert(third.deps)).toEqual({ status: "sent", count: 1 });
    const data = third.sent[0]!.data as { rows: readonly { slug: string }[] };
    expect(data.rows.map((r) => r.slug)).toEqual(["zeta-plumbing"]);
  });

  it("a run repeated inside its own slot (a retry after a failed send) sends the same rows again", async () => {
    const rows = [TAKEDOWNS[1]!];
    const failed = harness({
      readTakedowns: async () => rows,
      ...at("2026-09-24T06:03:00.000Z"),
      sender: () => ({
        async send() {
          throw Object.assign(new Error("smtp 450"), { name: "EmailError", kind: "upstream" });
        },
      }),
    });
    expect(await runTakedownOverdueAlert(failed.deps)).toEqual({ status: "send_failed", count: 1, error: "EmailError.upstream" });
    const retry = harness({ readTakedowns: async () => rows, ...at("2026-09-24T06:40:00.000Z") });
    expect(await runTakedownOverdueAlert(retry.deps)).toEqual({ status: "sent", count: 1 });
    expect(retry.sent).toHaveLength(1);
  });

  it("nothing newly overdue (open within the deadline, resolved, or alerted by an earlier run): no email, nothing logged, a 200", async () => {
    const { deps, sent, logs } = harness({ readTakedowns: async () => [TAKEDOWNS[2]!, TAKEDOWNS[3]!, TAKEDOWNS[4]!], ...at(RUN.toISOString()) });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "none_late" });
    expect(sent).toEqual([]);
    expect(logs).toEqual([]);
    expect(takedownOverdueStatusOf({ status: "none_late" })).toBe(200);
    const empty = harness({ readTakedowns: async () => [], ...at(RUN.toISOString()) });
    expect(await runTakedownOverdueAlert(empty.deps)).toEqual({ status: "none_late" });
  });

  it("O5: a failed read, an unset OPS_ALERT_TO, no sender, and a failed send each log one class-only line and fail the run", async () => {
    const run = at(RUN.toISOString());
    const failed = harness({ readTakedowns: async () => Promise.reject(new TypeError("down: pat@alpha.example")), ...run });
    expect(await runTakedownOverdueAlert(failed.deps)).toEqual({ status: "check_failed", error: "TypeError" });
    expect(failed.logs).toEqual(["[cron] take-down check failed: TypeError"]);

    const noRecipient = harness({ readTakedowns: async () => TAKEDOWNS, env: { CRON_SECRET: ENV.CRON_SECRET }, ...run });
    expect(await runTakedownOverdueAlert(noRecipient.deps)).toEqual({ status: "no_recipient", count: 2 });
    expect(noRecipient.logs).toEqual(["[cron] take-down alert not sent: OPS_ALERT_TO is not set (2 newly overdue)"]);

    const noSender = harness({ readTakedowns: async () => TAKEDOWNS, sender: () => null, ...run });
    expect(await runTakedownOverdueAlert(noSender.deps)).toEqual({ status: "no_sender", count: 2 });
    expect(noSender.logs).toEqual(["[cron] take-down alert not sent: no transactional sender (2 newly overdue)"]);

    const sendFailed = harness({
      readTakedowns: async () => TAKEDOWNS,
      ...run,
      sender: () => ({
        async send() {
          throw Object.assign(new Error("smtp 550 pat@alpha.example"), { name: "EmailError", kind: "upstream" });
        },
      }),
    });
    expect(await runTakedownOverdueAlert(sendFailed.deps)).toEqual({ status: "send_failed", count: 2, error: "EmailError.upstream" });
    expect(sendFailed.logs).toEqual(["[cron] take-down alert send failed: EmailError.upstream (2 newly overdue)"]);
    for (const outcome of [failed, noRecipient, noSender, sendFailed]) expect(outcome.sent).toEqual([]);
    expect(takedownOverdueStatusOf({ status: "check_failed", error: "TypeError" })).toBe(500);
  });

  it("more newly overdue requests than one alert lists: the count says all of them, the list is capped and passes the provider's gate", async () => {
    const total = OPS_ALERT_MAX_ROWS + 5;
    const many = Array.from({ length: total }, (_, i) => request(`r${i}`, `tenant-${i}`, "2026-09-22T14:00:00.000Z"));
    const { deps, sent } = harness({ readTakedowns: async () => many, ...at(RUN.toISOString()) });
    expect(await runTakedownOverdueAlert(deps)).toEqual({ status: "sent", count: total });
    const data = sent[0]!.data as { count: number; rows: readonly unknown[] };
    expect(data.count).toBe(total);
    expect(data.rows.length).toBe(OPS_ALERT_MAX_ROWS);
  });
});
