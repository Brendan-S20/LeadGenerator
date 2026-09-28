import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeTransactionalEmailProvider, OPS_ALERT_MAX_ROWS, renderMail, silentEmailLogger, type EmailMessage } from "@/lib/providers/email";
import type { SitePhotoActionRow } from "@/app/_lib/photos/review-tables";
import type { ServedSite } from "@/app/_lib/sites/store";
import { ownerLedgerStatusOf, runOwnerLedgerAlert, type OwnerLedgerAlertData, type UnnotifiedAlertDeps } from "./unnotified-alert";
import { loadUnfinishedOwnerChangesForOps, perSlugUnfinishedOwnerChangeReader, unnotifiedCutoff } from "./unnotified";

/**
 * GP5 (docs/03 INV-14, "Ruling 2026-09-28, a first generation places approved
 * owner photos"): the scheduled B3 check also reports a served version whose
 * owner-photo change has ids on no action_log row 36 hours after its
 * `generation.finishedAt`. Both ways: an unfinished version older than 36
 * hours alerts; a finished one, and an unfinished one younger than 36 hours,
 * do not. These are gate tests and do not get skipped.
 */

const NOW = new Date("2026-09-28T18:00:00.000Z");
const ENV = { OPS_ALERT_TO: "alerts@thenorth.example" };
const OLD = "2026-09-27T05:00:00.000Z"; // 37 hours before NOW
const YOUNG = "2026-09-27T07:00:00.000Z"; // 35 hours before NOW
const X = "m-crew-1";
// Real ref shapes: a files-mode content digest and a postgres sites row uuid.
const REF_FILES = "a".repeat(63) + "1";
const REF_PG = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

type Site = Pick<ServedSite, "ref" | "generation" | "inputs">;

const site = (ref: string, finishedAt: string, added: string[] = [X]): Site =>
  ({
    ref,
    generation: { channel: "fixture-replay", costUsd: 0, ms: 1, startedAt: finishedAt, finishedAt, qa: { passed: true, metrics: {}, findings: [] } },
    inputs: { ownerChange: { added, removed: [] } },
  }) as unknown as Site;

const row = (ref: string, added: string[]): SitePhotoActionRow =>
  ({
    id: `row-${ref}`,
    tenantId: "t",
    slug: "alpha-roofing",
    consentGrantId: "g",
    class: "site_photos",
    action: "site_photos.promote",
    target: `site:${ref}`,
    payload: { siteRef: ref, added, removed: [] },
    performedAt: OLD,
    notifiedAt: null,
  }) as unknown as SitePhotoActionRow;

function reader(sites: Record<string, Site | null>, actions: Record<string, SitePhotoActionRow[]> = {}) {
  return perSlugUnfinishedOwnerChangeReader(
    async () => Object.keys(sites),
    async (slug) => sites[slug] ?? null,
    async (slug) => actions[slug] ?? [],
  );
}

function harness(over: Partial<UnnotifiedAlertDeps> = {}) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const deps: UnnotifiedAlertDeps = {
    env: ENV,
    now: () => NOW,
    sender: () => ({
      async send(message) {
        sent.push(message);
      },
    }),
    log: (line) => logs.push(line),
    ...over,
  };
  return { deps, sent, logs };
}

const dataOf = (message: EmailMessage | undefined) => (message?.template === "ops_alert" ? message.data : null);

let outbox: string;
beforeEach(() => {
  outbox = mkdtempSync(join(tmpdir(), "customerready-gp5-"));
});
afterEach(() => {
  rmSync(outbox, { recursive: true, force: true });
});

/** The fake transactional provider, which runs the same send gate as SMTP (`sendProblemOf`, O1, O2). */
const outboxSender: UnnotifiedAlertDeps["sender"] = (env) => fakeTransactionalEmailProvider({ env, logger: silentEmailLogger, outbox: { dir: outbox } });

describe("GP5: the loader, both ways", () => {
  it("lists an unfinished version finished more than 36 hours ago, and only that one", async () => {
    const read = reader(
      {
        "alpha-roofing": site("v-old", OLD),
        "beta-hvac": site("v-young", YOUNG),
        "gamma-roofing": site("v-done", OLD),
        "delta-roofing": site("v-none", OLD, []),
        "epsilon-roofing": null,
      },
      { "gamma-roofing": [row("v-done", [X])] },
    );
    expect(await loadUnfinishedOwnerChangesForOps(NOW, read)).toEqual({
      ok: true,
      versions: [{ slug: "alpha-roofing", ref: "v-old", finishedAt: OLD, unlogged: 1 }],
    });
  });

  it("a row naming another version does not finish this one", async () => {
    const read = reader({ "alpha-roofing": site("v2", OLD) }, { "alpha-roofing": [row("v1", [X])] });
    const check = await loadUnfinishedOwnerChangesForOps(NOW, read);
    expect(check.ok && check.versions.map((v) => v.ref)).toEqual(["v2"]);
  });

  it("an unreadable finish time is listed, never hidden; a slug that cannot be read fails the check", async () => {
    const read = reader({ "alpha-roofing": site("v-x", "") });
    const check = await loadUnfinishedOwnerChangesForOps(NOW, read);
    expect(check.ok && check.versions.map((v) => v.ref)).toEqual(["v-x"]);
    const broken = perSlugUnfinishedOwnerChangeReader(
      async () => ["alpha-roofing"],
      async () => Promise.reject(new TypeError("boom")),
      async () => [],
    );
    expect(await loadUnfinishedOwnerChangesForOps(NOW, broken)).toEqual({ ok: false, error: "TypeError" });
  });

  it("GP5b: oldest first by the instant, not the stored text; unreadable finish times first, kept as read", async () => {
    // bravo's time is readable but not canonical: 07:00+05:00 is 02:00Z, older
    // than alpha's 05:00Z, yet it sorts after it as text. "not a time" sorts
    // after every digit as text. Ordered as strings this would be
    // [charlie, alpha, bravo, delta].
    const read = reader({
      "alpha-roofing": site("v-a", OLD),
      "bravo-heating": site("v-b", "2026-09-27T07:00:00+05:00"),
      "charlie-drains": site("v-c", ""),
      "delta-roofing": site("v-d", "not a time"),
    });
    const check = await loadUnfinishedOwnerChangesForOps(NOW, read);
    expect(check.ok && check.versions.map((v) => [v.slug, v.finishedAt])).toEqual([
      ["charlie-drains", ""],
      ["delta-roofing", "not a time"],
      ["bravo-heating", "2026-09-27T07:00:00+05:00"],
      ["alpha-roofing", OLD],
    ]);
  });

  it("reads at INV-2's 36-hour cutoff", async () => {
    const seen: string[] = [];
    await loadUnfinishedOwnerChangesForOps(NOW, async (before) => {
      seen.push(before);
      return [];
    });
    expect(seen).toEqual([unnotifiedCutoff(NOW)]);
  });
});

describe("GP5: the scheduled run", () => {
  it("an unfinished version past 36 hours alerts once, identifiers only, to OPS_ALERT_TO; a finished one does not", async () => {
    const late = harness({ readUnfinished: reader({ "alpha-roofing": site("v-old", OLD) }) });
    const outcome = await runOwnerLedgerAlert(late.deps);
    expect(outcome).toEqual({ status: "sent", count: 1 });
    expect(ownerLedgerStatusOf(outcome)).toBe(200);
    expect(late.sent).toHaveLength(1);
    const expected: OwnerLedgerAlertData = {
      kind: "owner_ledger_unfinished",
      thresholdHours: 36,
      checkedAt: NOW,
      count: 1,
      oldestAgeHours: 37,
      versions: [{ slug: "alpha-roofing", siteRef: "v-old", finishedAt: new Date(OLD), unlogged: 1 }],
    };
    // The provider's builder, not a stand-in: the ops_alert template, the env inbox, no reply-to.
    expect(late.sent[0]).toEqual({ to: ENV.OPS_ALERT_TO, template: "ops_alert", data: expected });
    expect(late.logs).toEqual([]);

    const finished = harness({ readUnfinished: reader({ "alpha-roofing": site("v-old", OLD) }, { "alpha-roofing": [row("v-old", [X])] }) });
    expect(await runOwnerLedgerAlert(finished.deps)).toEqual({ status: "none_late" });
    expect(finished.sent).toEqual([]);
    expect(finished.logs).toEqual([]);
  });

  it("through the provider's send gate: the mail names each slug and version ref, and no address, photo id or link", async () => {
    const readUnfinished = reader({
      "alpha-roofing": site(REF_FILES, OLD, [X, "m-crew-2"]),
      "bravo-heating": site(REF_PG, "2026-09-26T18:00:00.000Z", ["m-van-1"]),
      "charlie-drains": site(REF_FILES.replace("1", "2"), YOUNG),
    });
    const run = harness({ readUnfinished, sender: outboxSender });
    expect(await runOwnerLedgerAlert(run.deps)).toEqual({ status: "sent", count: 2 });
    const files = readdirSync(outbox);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(outbox, files[0]!), "utf8")) as { to: string; replyTo: unknown; template: string };
    expect(record).toMatchObject({ to: ENV.OPS_ALERT_TO, replyTo: null, template: "ops_alert" });

    const message: EmailMessage = {
      to: ENV.OPS_ALERT_TO,
      template: "ops_alert",
      data: {
        kind: "owner_ledger_unfinished",
        thresholdHours: 36,
        checkedAt: NOW,
        count: 2,
        oldestAgeHours: 48,
        versions: [
          { slug: "bravo-heating", siteRef: REF_PG, finishedAt: new Date("2026-09-26T18:00:00.000Z"), unlogged: 1 },
          { slug: "alpha-roofing", siteRef: REF_FILES, finishedAt: new Date(OLD), unlogged: 2 },
        ],
      },
    };
    expect(JSON.parse(readFileSync(join(outbox, files[0]!), "utf8")).data).toEqual(JSON.parse(JSON.stringify(message.data)));
    const { subject, text } = renderMail(message);
    expect(subject).toBe("CustomerReady ops alert: 2 site versions with owner photo changes unlogged past 36 hours");
    expect(text).toContain(`bravo-heating | ${REF_PG} | 2026-09-26T18:00:00.000Z | 1`);
    expect(text).toContain(`alpha-roofing | ${REF_FILES} | ${OLD} | 2`);
    expect(text).toContain("The oldest is 48 hours old.");
    expect(text).not.toContain("charlie-drains");
    for (const forbidden of ["@", "http", "/_media", "?", X, "m-crew-2", "m-van-1", String.fromCharCode(0x2014)]) {
      expect(text, forbidden).not.toContain(forbidden);
      expect(subject, forbidden).not.toContain(forbidden);
    }
  });

  it("an unreadable finish time is listed as unreadable and still sends; the oldest age comes from the readable ones", async () => {
    const readUnfinished = reader({ "alpha-roofing": site(REF_FILES, ""), "bravo-heating": site(REF_PG, OLD) });
    const run = harness({ readUnfinished, sender: outboxSender });
    expect(await runOwnerLedgerAlert(run.deps)).toEqual({ status: "sent", count: 2 });
    expect(readdirSync(outbox)).toHaveLength(1);
    const direct = harness({ readUnfinished });
    await runOwnerLedgerAlert(direct.deps);
    const data = dataOf(direct.sent[0]);
    expect(data).toMatchObject({ oldestAgeHours: 37, versions: [{ slug: "alpha-roofing", finishedAt: null }, { slug: "bravo-heating" }] });
    expect(renderMail(direct.sent[0]!).text).toContain(`alpha-roofing | ${REF_FILES} | unreadable | 1`);
  });

  it("GP5b: the loader's unreadable time maps to null and the age comes from the oldest readable version, even past the list cap", async () => {
    // More unreadable versions than one alert lists, plus one readable 40
    // hours old: the capped list is all unreadable, the age is still 40.
    const sites: Record<string, Site> = {};
    for (let i = 0; i < OPS_ALERT_MAX_ROWS; i += 1) sites[`site-${String(i).padStart(3, "0")}`] = site(i.toString(16).padStart(64, "a"), "");
    sites["zulu-roofing"] = site(REF_PG, "2026-09-27T07:00:00+05:00");
    const run = harness({ readUnfinished: reader(sites) });
    expect(await runOwnerLedgerAlert(run.deps)).toEqual({ status: "sent", count: OPS_ALERT_MAX_ROWS + 1 });
    const data = dataOf(run.sent[0]);
    expect(data?.kind === "owner_ledger_unfinished" && data.versions.every((v) => v.finishedAt === null)).toBe(true);
    expect(data).toMatchObject({ count: OPS_ALERT_MAX_ROWS + 1, oldestAgeHours: 40 });
    expect(data?.kind === "owner_ledger_unfinished" && data.versions).toHaveLength(OPS_ALERT_MAX_ROWS);
  });

  it("O1: without OPS_ALERT_TO nothing is built or sent, and the run fails visibly (no_recipient, 500, one line)", async () => {
    const noTo = harness({ readUnfinished: reader({ "alpha-roofing": site(REF_FILES, OLD) }), env: {} });
    const outcome = await runOwnerLedgerAlert(noTo.deps);
    expect(outcome).toEqual({ status: "no_recipient", count: 1 });
    expect(ownerLedgerStatusOf(outcome)).toBe(500);
    expect(noTo.sent).toEqual([]);
    expect(noTo.logs).toEqual(["[cron] owner ledger alert not sent: OPS_ALERT_TO is not set (1 unfinished)"]);
  });

  it("O5: no OPS_ALERT_TO, no sender, a failed send and a failed check each log one line and fail the run", async () => {
    const readUnfinished = reader({ "alpha-roofing": site("v-old", OLD) });
    const noTo = harness({ readUnfinished, env: {} });
    expect(await runOwnerLedgerAlert(noTo.deps)).toEqual({ status: "no_recipient", count: 1 });
    const noSender = harness({ readUnfinished, sender: () => null });
    expect(await runOwnerLedgerAlert(noSender.deps)).toEqual({ status: "no_sender", count: 1 });
    const failing = harness({
      readUnfinished,
      sender: () => ({
        async send() {
          throw Object.assign(new Error("x"), { name: "EmailError" });
        },
      }),
    });
    expect(await runOwnerLedgerAlert(failing.deps)).toMatchObject({ status: "send_failed", count: 1 });
    const broken = harness({ readUnfinished: async () => Promise.reject(new RangeError("down")) });
    expect(await runOwnerLedgerAlert(broken.deps)).toEqual({ status: "check_failed", error: "RangeError" });
    for (const h of [noTo, noSender, failing, broken]) {
      expect(h.logs).toHaveLength(1);
      expect(h.sent).toEqual([]);
    }
  });
});
