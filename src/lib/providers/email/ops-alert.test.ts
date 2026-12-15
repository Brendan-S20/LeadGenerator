/**
 * The internal ops alert, `ops_alert` (INV-8 amendment 2026-09-27c), through
 * both transactional adapters. Pins the conditions that are this provider's:
 *   O1  the recipient is OPS_ALERT_TO, read at send time, one plain address,
 *       with no fallback; any other `to` is refused;
 *   O2  the body is identifiers and numbers only, rendered here, with exactly
 *       the declared fields (a widened payload is refused past a cast), and
 *       no reply-to;
 *   O3  no customer-facing module can build it (a scan), and the INV-8
 *       separation scan covers the name (outbound/separation.test.ts).
 * O4 and O5 (cadence, visibility of a failed check) are the caller's; O6 is
 * `sitePhotoActions.listForOps` in the db provider.
 *
 * The second kind, `owner_ledger_unfinished` (INV-14 GP5, built by
 * `buildOwnerLedgerAlert`), is held to the same three below: same recipient
 * rule, its own closed key set, and the same caller scan.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { createTransport } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isEmailError } from "./errors";
import { sendProblemOf } from "./validate";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import {
  buildDuplicateCheckoutAlert,
  buildIntakePurgeAlert,
  buildIntakeReceivedAlert,
  buildLeadPurgeAlert,
  buildOpsAlert,
  buildOtherRequestReceivedAlert,
  buildOwnerLedgerAlert,
  buildTakedownOverdueAlert,
  buildGbpRemovalPendingAlert,
  OPS_ALERT_TO_ENV,
  opsAlertRecipient,
  requiresReplyTo,
  type EmailMessage,
  type GbpRemovalPendingAlertData,
  type OpsAlertData,
  type OwnerLedgerAlertData,
} from "./templates";

const INBOX = "ops@thenorth.example";
const ENV = { [OPS_ALERT_TO_ENV]: INBOX };
const ID_1 = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ID_2 = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

const data = (over: Partial<OpsAlertData> = {}): OpsAlertData => ({
  kind: "action_log_unnotified",
  thresholdHours: 36,
  checkedAt: new Date("2026-09-27T18:00:00.000Z"),
  count: 2,
  oldestAgeHours: 58,
  rows: [
    { actionId: ID_1, slug: "alpha-drains", actionClass: "site_photos", performedAt: new Date("2026-09-25T08:00:00.000Z") },
    { actionId: ID_2, slug: "bravo-heating", actionClass: "site_photos", performedAt: new Date("2026-09-26T05:30:00.000Z") },
  ],
  ...over,
});

const alert = (over: Partial<OpsAlertData> = {}, to = INBOX): EmailMessage => ({ to, template: "ops_alert", data: data(over) });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-ops-alert-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function adapters(env: Readonly<Record<string, string | undefined>>) {
  const json = createTransport({ jsonTransport: true });
  const mails: SmtpMail[] = [];
  const smtp = smtpTransactionalEmailProvider({
    config: { host: "smtp.example", port: 465, secure: true, user: "u@customerready.example", pass: "app-password", from: "hello@customerready.example" },
    logger: silentEmailLogger,
    env,
    transport: {
      async sendMail(mail) {
        mails.push(mail);
        return json.sendMail(mail);
      },
    },
    sleep: async () => undefined,
  });
  const fake = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir }, env });
  return { smtp, fake, mails };
}

async function refusedByBoth(message: EmailMessage, env: Readonly<Record<string, string | undefined>>, kind: string, label: string) {
  const { smtp, fake, mails } = adapters(env);
  for (const send of [() => fake.send(message), () => smtp.send(message)]) {
    const error = await send().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isEmailError(error) && error.kind, label).toBe(kind);
  }
  expect(readdirSync(dir), label).toEqual([]);
  expect(mails, label).toEqual([]);
}

describe("O1: the recipient is OPS_ALERT_TO and nothing else", () => {
  it("opsAlertRecipient reads one plain address, trimmed, and is null for anything else; there is no fallback", () => {
    expect(opsAlertRecipient({ [OPS_ALERT_TO_ENV]: `  ${INBOX}\n` })).toBe(INBOX);
    for (const bad of [undefined, "", "   ", "ops", "Ops <ops@thenorth.example>", "a@b.example, c@d.example", "ops@thenorth.example\r\nBcc: x@y.example"]) {
      expect(opsAlertRecipient({ [OPS_ALERT_TO_ENV]: bad }), String(bad)).toBeNull();
    }
    expect(opsAlertRecipient({ NORTHLIGHT_REPLY_TO: INBOX })).toBeNull();
  });

  it("buildOpsAlert takes the address from the environment only, and builds nothing when it is unset", () => {
    expect(buildOpsAlert(data(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: data() });
    expect(buildOpsAlert(data(), {})).toBeNull();
    // The signature has no address parameter: a caller cannot choose one.
    expect(buildOpsAlert.length).toBe(1);
  });

  it("sends through both adapters to the configured inbox, read at send time", async () => {
    const env: Record<string, string | undefined> = { ...ENV };
    const { smtp, fake, mails } = adapters(env);
    await fake.send(alert());
    await smtp.send(alert());
    expect(mails.map((m) => m.to)).toEqual([INBOX]);
    const [file] = readdirSync(dir);
    expect(JSON.parse(readFileSync(join(dir, file!), "utf8"))).toMatchObject({ to: INBOX, replyTo: null, template: "ops_alert" });
    // Changed after the adapter was built: the next send reads the new value.
    env[OPS_ALERT_TO_ENV] = "other@thenorth.example";
    await expect(smtp.send(alert())).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
  });

  it("unset or malformed: not_configured, nothing written or sent", async () => {
    await refusedByBoth(alert(), {}, "not_configured", "unset");
    await refusedByBoth(alert(), { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" }, "not_configured", "a list");
  });

  it("any other `to`, a customer's address included, is refused", async () => {
    await refusedByBoth(alert({}, "owner@alpha.example"), ENV, "invalid_request", "a customer address");
    await refusedByBoth(alert({}, "OPS@thenorth.example"), ENV, "invalid_request", "a case variant");
  });
});

describe("O2: identifiers only, rendered here, no reply-to", () => {
  it("renders counts, ages, and per row the id, slug, class and time; no address, link or customer words", () => {
    const { subject, text } = renderMail(alert());
    expect(subject).toBe("CustomerReady ops alert: 2 action_log rows unnotified past 36 hours");
    expect(text).toContain("2 action_log rows still have no owner notice");
    expect(text).toContain("The oldest is 58 hours old.");
    expect(text).toContain(`${ID_1} | alpha-drains | site_photos | 2026-09-25T08:00:00.000Z`);
    expect(text).toContain(`${ID_2} | bravo-heating | site_photos | 2026-09-26T05:30:00.000Z`);
    expect(text).toContain("never sets notified_at");
    for (const forbidden of ["@", "http", "?", String.fromCharCode(0x2014)]) expect(text, forbidden).not.toContain(forbidden);
    expect(renderMail(alert({ count: 1, rows: [data().rows[0]!] })).subject).toBe("CustomerReady ops alert: 1 action_log row unnotified past 36 hours");
    expect(renderMail(alert({ count: 9 })).text).toContain("The 2 oldest are listed below.");
  });

  it("the template carries no reply-to, and one is refused", async () => {
    expect(requiresReplyTo("ops_alert")).toBe(false);
    await refusedByBoth({ ...alert(), replyTo: INBOX } as unknown as EmailMessage, ENV, "invalid_request", "a reply-to");
  });

  const widened: Array<[string, EmailMessage]> = [
    ["an owner address riding in the data", { ...alert(), data: { ...data(), ownerEmail: "owner@alpha.example" } } as unknown as EmailMessage],
    ["a sentence riding in the data", { ...alert(), data: { ...data(), text: "Alpha Drains, licensed since 1998" } } as unknown as EmailMessage],
    ["a payload riding on a row", alert({ rows: [{ ...data().rows[0]!, payload: { added: ["m1"] } } as never] })],
    ["an address as the slug", alert({ rows: [{ ...data().rows[0]!, slug: "owner@alpha.example" }] })],
    ["a link as the class", alert({ rows: [{ ...data().rows[0]!, actionClass: "https://x.example/?t=1" }] })],
    ["a non-uuid id", alert({ rows: [{ ...data().rows[0]!, actionId: "row-1" }] })],
    ["a time that is not a time", alert({ rows: [{ ...data().rows[0]!, performedAt: new Date(Number.NaN) }] })],
    ["no rows", alert({ rows: [], count: 0 })],
    ["a count below the rows listed", alert({ count: 1 })],
    ["an oldest age under the threshold", alert({ oldestAgeHours: 12 })],
    ["a fractional count", alert({ count: 2.5 })],
    ["an unknown kind", alert({ kind: "anything" as never })],
    ["too many rows", alert({ rows: Array.from({ length: 201 }, () => data().rows[0]!), count: 201 })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }
});

describe("O3: no customer-facing module can build an ops alert", () => {
  const SRC = join(process.cwd(), "src");
  /** Where a caller may live: this provider, the operator console's loaders and pages, the cron routes, and scripts. */
  const ALLOWED = [join(SRC, "lib/providers/email"), join(SRC, "app/_lib/ops"), join(SRC, "app/control/ops"), join(SRC, "app/api/cron")];
  const NAMES =
    /["'`]ops_alert["'`]|\bbuildOpsAlert\b|\bbuildOwnerLedgerAlert\b|\bbuildLeadPurgeAlert\b|\bbuildDuplicateCheckoutAlert\b|\bbuildIntakeReceivedAlert\b|\bbuildOtherRequestReceivedAlert\b|\bbuildIntakePurgeAlert\b|\bbuildTakedownOverdueAlert\b|\bbuildGbpRemovalPendingAlert\b|\bbuildSmsUsageSpikeAlert\b|\bOPS_ALERT_TO\b|\bopsAlertRecipient\b/;

  function sources(d: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const path = join(d, name);
      if (statSync(path).isDirectory()) out.push(...sources(path));
      else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
    }
    return out;
  }

  it("the names appear in no source outside the allowed callers", () => {
    const offenders = sources(SRC)
      .filter((f) => !ALLOWED.some((dir) => f === dir || f.startsWith(dir + sep)))
      .filter((f) => NAMES.test(readFileSync(f, "utf8")))
      .map((f) => relative(process.cwd(), f));
    expect(offenders).toEqual([]);
  });

  it("the scan is not vacuous: it finds the names where they are defined", () => {
    expect(NAMES.test(readFileSync(join(SRC, "lib/providers/email/templates.ts"), "utf8"))).toBe(true);
    expect(NAMES.test('import { buildOpsAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildOwnerLedgerAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildLeadPurgeAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildDuplicateCheckoutAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildIntakeReceivedAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildOtherRequestReceivedAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildIntakePurgeAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildTakedownOverdueAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('import { buildGbpRemovalPendingAlert } from "@/lib/providers/email";')).toBe(true);
    expect(NAMES.test('const t = "ops_alert";')).toBe(true);
    expect(NAMES.test("const opsAlertCount = 1;")).toBe(false);
  });
});

// ------------------------------------------------------ owner_ledger_unfinished (GP5)

const REF_FILES = "3f".repeat(32);
const REF_PG = "0c0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

const ledger = (over: Partial<OwnerLedgerAlertData> = {}): OwnerLedgerAlertData => ({
  kind: "owner_ledger_unfinished",
  thresholdHours: 36,
  checkedAt: new Date("2026-09-28T18:00:00.000Z"),
  count: 2,
  oldestAgeHours: 48,
  versions: [
    { slug: "alpha-roofing", siteRef: REF_FILES, finishedAt: new Date("2026-09-26T18:00:00.000Z"), unlogged: 2 },
    { slug: "bravo-heating", siteRef: REF_PG, finishedAt: null, unlogged: 1 },
  ],
  ...over,
});

const ledgerAlert = (over: Partial<OwnerLedgerAlertData> = {}, to = INBOX): EmailMessage => ({ to, template: "ops_alert", data: ledger(over) });

describe("GP5 kind: buildOwnerLedgerAlert, O1 to O3", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, with no reply-to, and nothing when it is unset or malformed", () => {
    expect(buildOwnerLedgerAlert(ledger(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: ledger() });
    expect(buildOwnerLedgerAlert(ledger(), { [OPS_ALERT_TO_ENV]: `  ${INBOX} ` })).toEqual({ to: INBOX, template: "ops_alert", data: ledger() });
    for (const env of [{}, { [OPS_ALERT_TO_ENV]: "" }, { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" }, { NORTHLIGHT_REPLY_TO: INBOX }]) {
      expect(buildOwnerLedgerAlert(ledger(), env), JSON.stringify(env)).toBeNull();
    }
    expect(buildOwnerLedgerAlert.length).toBe(1);
    expect(Object.keys(buildOwnerLedgerAlert(ledger(), ENV)!)).toEqual(["to", "template", "data"]);
  });

  it("sends through both adapters to the configured inbox", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    await fake.send(buildOwnerLedgerAlert(ledger(), ENV)!);
    await smtp.send(buildOwnerLedgerAlert(ledger(), ENV)!);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    const [file] = readdirSync(dir);
    expect(JSON.parse(readFileSync(join(dir, file!), "utf8"))).toMatchObject({ to: INBOX, replyTo: null, template: "ops_alert", data: { kind: "owner_ledger_unfinished" } });
  });

  it("renders slugs, version refs, finish times and counts; no address, link, photo or customer words", () => {
    const { subject, text } = renderMail(ledgerAlert());
    expect(subject).toBe("CustomerReady ops alert: 2 site versions with owner photo changes unlogged past 36 hours");
    expect(text).toContain("The oldest is 48 hours old.");
    expect(text).toContain(`alpha-roofing | ${REF_FILES} | 2026-09-26T18:00:00.000Z | 2`);
    expect(text).toContain(`bravo-heating | ${REF_PG} | unreadable | 1`);
    expect(text).toContain("never sets notified_at");
    for (const forbidden of ["@", "http", "?", "/_media", String.fromCharCode(0x2014)]) {
      expect(text, forbidden).not.toContain(forbidden);
      expect(subject, forbidden).not.toContain(forbidden);
    }
    const one = renderMail(ledgerAlert({ count: 1, versions: [ledger().versions[0]!] }));
    expect(one.subject).toBe("CustomerReady ops alert: 1 site version with owner photo changes unlogged past 36 hours");
    expect(one.text).toContain("It is listed below.");
    expect(renderMail(ledgerAlert({ count: 9 })).text).toContain("The 2 oldest are listed below.");
  });

  it("the B3 kind still renders as before (the two kinds do not bleed)", () => {
    expect(renderMail(alert()).text).toContain(`${ID_1} | alpha-drains | site_photos`);
    expect(renderMail(alert()).text).not.toContain("site version");
    expect(renderMail(ledgerAlert()).text).not.toContain("action_log id |");
  });

  const v0 = () => ledger().versions[0]!;
  const widenedLedger: Array<[string, EmailMessage]> = [
    ["an owner address riding in the data", { ...ledgerAlert(), data: { ...ledger(), ownerEmail: "owner@alpha.example" } } as unknown as EmailMessage],
    ["the B3 rows key on this kind", { ...ledgerAlert(), data: { ...ledger(), rows: [] } } as unknown as EmailMessage],
    ["this kind's versions under the B3 kind", { ...ledgerAlert(), data: { ...ledger(), kind: "action_log_unnotified" } } as unknown as EmailMessage],
    ["a photo URL riding on a version", ledgerAlert({ versions: [{ ...v0(), photoUrl: "/_media/alpha-roofing/m-crew-1.webp" } as never] })],
    ["photo ids riding on a version", ledgerAlert({ versions: [{ ...v0(), added: ["m-crew-1"] } as never] })],
    ["a photo URL as the ref", ledgerAlert({ versions: [{ ...v0(), siteRef: "https://alpha.customerready.app/_media/m.webp" }] })],
    ["a free-text ref", ledgerAlert({ versions: [{ ...v0(), siteRef: "v-old" }] })],
    ["an address as the slug", ledgerAlert({ versions: [{ ...v0(), slug: "owner@alpha.example" }] })],
    ["a time that is not a time", ledgerAlert({ versions: [{ ...v0(), finishedAt: new Date(Number.NaN) }] })],
    ["a time as a string", ledgerAlert({ versions: [{ ...v0(), finishedAt: "2026-09-26" as never }] })],
    ["a zero unlogged count", ledgerAlert({ versions: [{ ...v0(), unlogged: 0 }] })],
    ["a fractional unlogged count", ledgerAlert({ versions: [{ ...v0(), unlogged: 1.5 }] })],
    ["no versions", ledgerAlert({ versions: [], count: 0 })],
    ["a count below the versions listed", ledgerAlert({ count: 1 })],
    ["an oldest age under the threshold", ledgerAlert({ oldestAgeHours: 12 })],
    ["too many versions", ledgerAlert({ versions: Array.from({ length: 201 }, () => v0()), count: 201 })],
  ];
  for (const [label, message] of widenedLedger) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }

  it("any other `to` is refused, and unset is not_configured", async () => {
    await refusedByBoth(ledgerAlert({}, "owner@alpha.example"), ENV, "invalid_request", "a customer address");
    await refusedByBoth(ledgerAlert(), {}, "not_configured", "unset");
    await refusedByBoth({ ...ledgerAlert(), replyTo: INBOX } as unknown as EmailMessage, ENV, "invalid_request", "a reply-to");
  });
});

// ---------------------------------------------------------- lead_purge_unfinished

const CHECKED = new Date("2026-10-02T04:30:00.000Z");

describe("lead purge kind: buildLeadPurgeAlert, O1 to O3, counts only (ruling ll1 Part 2, retention)", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, from the purge's own counts, and nothing when unset or malformed", () => {
    expect(buildLeadPurgeAlert({ failed: false, pastPurge: 3, checkedAt: CHECKED }, ENV)).toEqual({
      to: INBOX,
      template: "ops_alert",
      data: { kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: 3 },
    });
    expect(buildLeadPurgeAlert({ failed: true, pastPurge: null, checkedAt: CHECKED }, {})).toBeNull();
    expect(buildLeadPurgeAlert({ failed: true, pastPurge: null, checkedAt: CHECKED }, { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" })).toBeNull();
    expect(requiresReplyTo("ops_alert")).toBe(false);
  });

  it("sends through both adapters to the configured inbox: a failed run with no count, and rows past purge", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    for (const counts of [
      { failed: true, pastPurge: null, checkedAt: CHECKED },
      { failed: true, pastPurge: 0, checkedAt: CHECKED },
      { failed: false, pastPurge: 2, checkedAt: CHECKED },
    ]) {
      const message = buildLeadPurgeAlert(counts, ENV)!;
      await fake.send(message);
      await smtp.send(message);
    }
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([
      [INBOX, undefined],
      [INBOX, undefined],
      [INBOX, undefined],
    ]);
    expect(readdirSync(dir)).toHaveLength(3);
  });

  it("renders counts and a time only: no business, no requester, no id, no link", () => {
    const failed = renderMail(buildLeadPurgeAlert({ failed: true, pastPurge: null, checkedAt: CHECKED }, ENV)!);
    expect(failed.subject).toBe("CustomerReady ops alert: the quote request purge failed");
    expect(failed.text).toContain("The daily purge of quote requests did not finish.");
    expect(failed.text).toContain("could not be read");
    expect(failed.text).toContain("Checked at 2026-10-02T04:30:00.000Z.");
    const late = renderMail(buildLeadPurgeAlert({ failed: false, pastPurge: 1, checkedAt: CHECKED }, ENV)!);
    expect(late.subject).toBe("CustomerReady ops alert: 1 quote request past the purge date");
    expect(late.text).toContain("1 quote request is at or past the purge date.");
    const many = renderMail(buildLeadPurgeAlert({ failed: false, pastPurge: 4, checkedAt: CHECKED }, ENV)!);
    expect(many.subject).toBe("CustomerReady ops alert: 4 quote requests past the purge date");
    for (const { subject, text } of [failed, late, many]) {
      expect(`${subject}\n${text}`).not.toMatch(/https?:|@|[0-9a-f]{8}-[0-9a-f]{4}-|\u2014/);
    }
  });

  const purge = (data: Record<string, unknown>): EmailMessage => ({ to: INBOX, template: "ops_alert", data } as unknown as EmailMessage);
  const widened: Array<[string, EmailMessage]> = [
    ["a slug riding along", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: 1, slug: "alpha-roofing" })],
    ["a requester's email riding along", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: 1, email: "ana@example.com" })],
    ["rows riding along", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: 1, rows: [] })],
    ["no count on a run that did not fail", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: null })],
    ["nothing to alert", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: false, count: 0 })],
    ["a fractional count", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: true, count: 1.5 })],
    ["failed as text", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: "yes", count: 1 })],
    ["no time", purge({ kind: "lead_purge_unfinished", checkedAt: "today", failed: true, count: null })],
    ["a missing key", purge({ kind: "lead_purge_unfinished", checkedAt: CHECKED, failed: true })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }

  it("any other `to` is refused, a reply-to is refused, and unset is not_configured", async () => {
    const message = buildLeadPurgeAlert({ failed: true, pastPurge: null, checkedAt: CHECKED }, ENV)!;
    await refusedByBoth({ ...message, to: "owner@alpha.example" }, ENV, "invalid_request", "a customer address");
    await refusedByBoth({ ...message, replyTo: INBOX } as unknown as EmailMessage, ENV, "invalid_request", "a reply-to");
    await refusedByBoth(message, {}, "not_configured", "unset");
  });
});

// ------------------------------------------------------------ takedown_overdue (issue #41)

const OVEROVERDUE_DUE_RECEIVED = new Date("2026-11-13T15:00:00.000Z");
const OVERDUE_DUE = new Date("2026-11-16T15:00:00.000Z");
const overdueData = (over: Record<string, unknown> = {}) => ({
  kind: "takedown_overdue" as const,
  checkedAt: CHECKED,
  count: 1,
  rows: [{ slug: "alpha-roofing", receivedAt: OVEROVERDUE_DUE_RECEIVED, dueAt: OVERDUE_DUE }],
  ...over,
});

describe("overdue take-down kind: buildTakedownOverdueAlert, O1 to O3, identifiers and times only (issue #41)", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, and nothing when unset or malformed", () => {
    expect(buildTakedownOverdueAlert(overdueData(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: overdueData() });
    expect(buildTakedownOverdueAlert(overdueData(), {})).toBeNull();
    expect(buildTakedownOverdueAlert(overdueData(), { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" })).toBeNull();
  });

  it("sends through both adapters to the configured inbox, with no reply-to", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    const message = buildTakedownOverdueAlert(overdueData({ count: 3 }), ENV)!;
    await fake.send(message);
    await smtp.send(message);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("renders the slug, the receipt and due times and the counts; no requester, no address, no message, no link", () => {
    const one = renderMail(buildTakedownOverdueAlert(overdueData(), ENV)!);
    expect(one.subject).toBe("CustomerReady ops alert: 1 take-down request past the 1 business day deadline");
    expect(one.text).toContain("alpha-roofing | 2026-11-13T15:00:00.000Z | 2026-11-16T15:00:00.000Z");
    expect(one.text).toContain("It is listed below.");
    expect(one.text).toContain("Checked at 2026-10-02T04:30:00.000Z.");
    const capped = renderMail(buildTakedownOverdueAlert(overdueData({ count: 5 }), ENV)!);
    expect(capped.subject).toBe("CustomerReady ops alert: 5 take-down requests past the 1 business day deadline");
    expect(capped.text).toContain("The 1 oldest are listed below.");
    for (const { subject, text } of [one, capped]) {
      expect(`${subject}\n${text}`).not.toMatch(/https?:|@|[0-9a-f]{8}-[0-9a-f]{4}-|\u2014/);
    }
  });

  const msg = (data: Record<string, unknown>): EmailMessage => ({ to: INBOX, template: "ops_alert", data } as unknown as EmailMessage);
  const widened: Array<[string, EmailMessage]> = [
    ["a requester's email riding along", msg(overdueData({ requesterEmail: "pat@alpha.example" }))],
    ["a message riding along", msg(overdueData({ message: "please" }))],
    ["a row with the requester's name", msg(overdueData({ rows: [{ slug: "alpha-roofing", receivedAt: OVEROVERDUE_DUE_RECEIVED, dueAt: OVERDUE_DUE, requesterName: "Pat" }] }))],
    ["no rows", msg(overdueData({ rows: [] }))],
    ["a count below the rows listed", msg(overdueData({ count: 0 }))],
    ["a fractional count", msg(overdueData({ count: 1.5 }))],
    ["due before received", msg(overdueData({ rows: [{ slug: "alpha-roofing", receivedAt: OVERDUE_DUE, dueAt: OVEROVERDUE_DUE_RECEIVED }] }))],
    ["a row slug that is not a slug", msg(overdueData({ rows: [{ slug: "Alpha Roofing!", receivedAt: OVEROVERDUE_DUE_RECEIVED, dueAt: OVERDUE_DUE }] }))],
    ["no time", msg(overdueData({ checkedAt: "today" }))],
    ["a missing key", msg({ kind: "takedown_overdue", checkedAt: CHECKED, count: 1 })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }

  it("any other `to` is refused, a reply-to is refused, and unset is not_configured", async () => {
    const message = buildTakedownOverdueAlert(overdueData(), ENV)!;
    await refusedByBoth({ ...message, to: "owner@alpha.example" }, ENV, "invalid_request", "a customer address");
    await refusedByBoth({ ...message, replyTo: INBOX } as unknown as EmailMessage, ENV, "invalid_request", "a reply-to");
    await refusedByBoth(message, {}, "not_configured", "unset");
  });
});

// ------------------------------------------------------ gbp_removal_pending (issue #64)

const GBP_REQUESTED = new Date("2026-11-16T15:00:00.000Z");
const GBP_DUE = new Date("2026-11-25T00:00:00.000Z");
const gbpData = (over: Partial<GbpRemovalPendingAlertData> | Record<string, unknown> = {}): GbpRemovalPendingAlertData => ({
  kind: "gbp_removal_pending" as const,
  checkedAt: CHECKED,
  thresholdBusinessDays: 5,
  count: 1,
  rows: [{ slug: "alpha-roofing", cause: "removal_requested" as const, requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }],
  ...over,
});

describe("pending Business Profile removal kind: buildGbpRemovalPendingAlert, O1 to O3, identifiers and times only (issue #64)", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, and nothing when unset or malformed", () => {
    expect(buildGbpRemovalPendingAlert(gbpData(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: gbpData() });
    expect(buildGbpRemovalPendingAlert(gbpData(), {})).toBeNull();
    expect(buildGbpRemovalPendingAlert(gbpData(), { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" })).toBeNull();
  });

  it("sends through both adapters to the configured inbox, with no reply-to", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    const message = buildGbpRemovalPendingAlert(gbpData({ count: 3 }), ENV)!;
    await fake.send(message);
    await smtp.send(message);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("renders the slug, the request time, the due date and the counts; no location, no Google id, no link", () => {
    const one = renderMail(buildGbpRemovalPendingAlert(gbpData(), ENV)!);
    expect(one.subject).toBe("CustomerReady ops alert: 1 Business Profile removal not confirmed after 5 business days");
    expect(one.text).toContain("alpha-roofing | removal_requested | 2026-11-16T15:00:00.000Z | 2026-11-25");
    expect(one.text).toContain("While /ops/gbp is off, the rows in this alert are the list.");
    expect(one.text).toContain("It is listed below.");
    const capped = renderMail(buildGbpRemovalPendingAlert(gbpData({ count: 5 }), ENV)!);
    expect(capped.subject).toBe("CustomerReady ops alert: 5 Business Profile removals not confirmed after 5 business days");
    expect(capped.text).toContain("The 1 oldest are listed below.");
    for (const { subject, text } of [one, capped]) {
      expect(`${subject}\n${text}`).not.toMatch(/https?:|@|[0-9a-f]{8}-[0-9a-f]{4}-|accounts\/|locations\/|\u2014/);
    }
  });

  it("an access-check row renders its cause and never says the owner asked or that our side was revoked when the owner asked", () => {
    const rows = [{ slug: "alpha-roofing", cause: "access_check:no_owner" as const, requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }];
    const message = buildGbpRemovalPendingAlert(gbpData({ rows }), ENV)!;
    expect(sendProblemOf(message, ENV)).toBeNull();
    const { subject, text } = renderMail(message);
    expect(text).toContain("alpha-roofing | access_check:no_owner | 2026-11-16T15:00:00.000Z | 2026-11-25");
    expect(`${subject}\n${text}`).not.toMatch(/owner asked/i);
    expect(`${subject}\n${text}`).not.toMatch(/when the owner asked/i);
    expect(text).toContain(
      "1 Business Profile removal of CustomerReady's manager account has not been confirmed by Google 5 business days after the removal was requested. The daily job retries the removal at Google. INV-5 is still seven business days from the request time, so remove the account by hand at Google before the due date if the retry keeps failing. This alert repeats each day until Google confirms. It is listed below.",
    );
  });

  const msg = (data: object): EmailMessage => ({ to: INBOX, template: "ops_alert", data } as unknown as EmailMessage);
  const widened: Array<[string, EmailMessage]> = [
    ["a location id riding along", msg(gbpData({ locationId: "9876543210" }))],
    ["a row with no cause", msg(gbpData({ rows: [{ slug: "alpha-roofing", requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }] }))],
    ["a cause that is not on the list", msg(gbpData({ rows: [{ slug: "alpha-roofing", cause: "owner_asked", requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }] }))],
    ["an access check with an unknown reason", msg(gbpData({ rows: [{ slug: "alpha-roofing", cause: "access_check:Alpha Roofing", requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }] }))],
    ["a row with the business name", msg(gbpData({ rows: [{ slug: "alpha-roofing", cause: "removal_requested", requestedAt: GBP_REQUESTED, dueBy: GBP_DUE, businessName: "Alpha Roofing" }] }))],
    ["no rows", msg(gbpData({ rows: [] }))],
    ["a count below the rows listed", msg(gbpData({ count: 0 }))],
    ["a zero threshold", msg(gbpData({ thresholdBusinessDays: 0 }))],
    ["due before requested", msg(gbpData({ rows: [{ slug: "alpha-roofing", cause: "removal_requested", requestedAt: GBP_DUE, dueBy: GBP_REQUESTED }] }))],
    ["a row slug that is not a slug", msg(gbpData({ rows: [{ slug: "Alpha Roofing!", cause: "removal_requested", requestedAt: GBP_REQUESTED, dueBy: GBP_DUE }] }))],
    ["no time", msg(gbpData({ checkedAt: "today" }))],
    ["a missing key", msg({ kind: "gbp_removal_pending", checkedAt: CHECKED, count: 1, rows: [] })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }

  it("any other `to` is refused, a reply-to is refused, and unset is not_configured", async () => {
    const message = buildGbpRemovalPendingAlert(gbpData(), ENV)!;
    await refusedByBoth({ ...message, to: "owner@alpha.example" }, ENV, "invalid_request", "a customer address");
    await refusedByBoth({ ...message, replyTo: INBOX } as unknown as EmailMessage, ENV, "invalid_request", "a reply-to");
    await refusedByBoth(message, {}, "not_configured", "unset");
  });
});

// ---------------------------------------------------------- duplicate_checkout (issue #38)

const FOUND = new Date("2026-10-17T21:15:00.000Z");
const dupData = (over: Record<string, unknown> = {}) => ({
  kind: "duplicate_checkout" as const,
  slug: "alpha-roofing",
  planSessionId: "cs_test_planFirst1",
  duplicateSessionId: "cs_test_secondPaid2",
  eventId: "evt_1TESTdup",
  live: false,
  detectedAt: FOUND,
  ...over,
});

describe("paid duplicate kind: buildDuplicateCheckoutAlert, O1 to O3, identifiers only (issue #38)", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, and nothing when unset or malformed", () => {
    expect(buildDuplicateCheckoutAlert(dupData(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: dupData() });
    expect(buildDuplicateCheckoutAlert(dupData(), {})).toBeNull();
    expect(buildDuplicateCheckoutAlert(dupData(), { [OPS_ALERT_TO_ENV]: "a@b.example, c@d.example" })).toBeNull();
  });

  it("sends through both adapters to the configured inbox, with no reply-to", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    const message = buildDuplicateCheckoutAlert(dupData(), ENV)!;
    await fake.send(message);
    await smtp.send(message);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("renders the tenant, both sessions, the event, the mode and who acts, and no address or link", () => {
    const { subject, text } = renderMail(buildDuplicateCheckoutAlert(dupData(), ENV)!);
    expect(subject).toBe("CustomerReady ops alert: a second paid checkout for alpha-roofing (TEST)");
    expect(text).toContain("Tenant: alpha-roofing");
    expect(text).toContain("Plan's checkout session (keep): cs_test_planFirst1");
    expect(text).toContain("Second checkout session (refund and cancel): cs_test_secondPaid2");
    expect(text).toContain("Stripe event: evt_1TESTdup");
    expect(text).toContain("Brendan acts on this in the Stripe dashboard: refund the second payment in full and cancel the second subscription now.");
    expect(text).toContain("docs/12-go-live.md, section 5a");
    expect(`${subject}\n${text}`).not.toMatch(/https?:|@/);
    expect(`${subject}\n${text}`.includes(String.fromCharCode(0x2014))).toBe(false);
    expect(renderMail(buildDuplicateCheckoutAlert(dupData({ live: true, planSessionId: null, eventId: null }), ENV)!).text).toContain("none on record");
  });

  const dup = (over: Record<string, unknown>): EmailMessage => ({ to: INBOX, template: "ops_alert", data: dupData(over) } as unknown as EmailMessage);
  const widened: Array<[string, EmailMessage]> = [
    ["an owner email riding along", dup({ email: "owner@alpha.example" })],
    ["an amount riding along", dup({ amountUsd: 149 })],
    ["the same session twice", dup({ planSessionId: "cs_test_secondPaid2" })],
    ["a duplicate that is not a session id", dup({ duplicateSessionId: "sub_1TEST" })],
    ["a slug that is not a slug", dup({ slug: "Alpha Roofing" })],
    ["an event id that is not Stripe's", dup({ eventId: "event-1" })],
    ["live as text", dup({ live: "no" })],
    ["no time", dup({ detectedAt: "now" })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }

  it("any other `to` is refused, and unset is not_configured", async () => {
    const message = buildDuplicateCheckoutAlert(dupData(), ENV)!;
    await refusedByBoth({ ...message, to: "owner@alpha.example" }, ENV, "invalid_request", "a customer address");
    await refusedByBoth(message, {}, "not_configured", "unset");
  });
});

// ---------------------------------------------------------- intake_received (issue #39)

const RECEIVED = new Date("2026-10-18T14:05:00.000Z");
const intakeData = (over: Record<string, unknown> = {}) => ({
  kind: "intake_received" as const,
  businessName: "Alpha Roofing",
  trade: "Roofing",
  city: "Lansing",
  state: "MI",
  link: "https://customerready.app/ops/intake",
  receivedAt: RECEIVED,
  ...over,
});

describe("new request kind: buildIntakeReceivedAlert, O1 and O3, no contact details (issue #39)", () => {
  it("builds the ops_alert template to OPS_ALERT_TO only, and nothing when unset", () => {
    expect(buildIntakeReceivedAlert(intakeData(), ENV)).toEqual({ to: INBOX, template: "ops_alert", data: intakeData() });
    expect(buildIntakeReceivedAlert(intakeData(), {})).toBeNull();
  });

  it("sends through both adapters to the configured inbox, with no reply-to", async () => {
    const { smtp, fake, mails } = adapters(ENV);
    const message = buildIntakeReceivedAlert(intakeData(), ENV)!;
    await fake.send(message);
    await smtp.send(message);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it("renders the business, trade, city, state and the intake list link, and no address", () => {
    const { subject, text } = renderMail(buildIntakeReceivedAlert(intakeData(), ENV)!);
    expect(subject).toBe("CustomerReady: new start form request from Alpha Roofing");
    expect(text).toContain("Business: Alpha Roofing");
    expect(text).toContain("Trade: Roofing");
    expect(text).toContain("Where: Lansing, MI");
    expect(text).toContain("https://customerready.app/ops/intake");
    expect(`${subject}\n${text}`).not.toContain("@");
    expect(`${subject}\n${text}`.includes(String.fromCharCode(0x2014))).toBe(false);
    expect(renderMail(buildIntakeReceivedAlert(intakeData({ state: null }), ENV)!).text).toContain("Where: Lansing\n");
  });

  const intake = (over: Record<string, unknown>): EmailMessage => ({ to: INBOX, template: "ops_alert", data: intakeData(over) } as unknown as EmailMessage);
  const widened: Array<[string, EmailMessage]> = [
    ["a phone number riding along", intake({ phone: "5175550100" })],
    ["an email riding along", intake({ email: "owner@alpha.example" })],
    ["a license riding along", intake({ license: "2101234567" })],
    ["an owner name riding along", intake({ ownerName: "Pat Doe" })],
    ["an address inside the business name", intake({ businessName: "owner@alpha.example" })],
    ["a line break in the business name", intake({ businessName: "Alpha\r\nBcc: x" })],
    ["a link in the business name", intake({ businessName: "Alpha https://evil.example" })],
    ["a link in the city", intake({ city: "ftp://evil.example" })],
    ["an empty city", intake({ city: " " })],
    ["a state that is not a code", intake({ state: "Michigan" })],
    ["a link anywhere else", intake({ link: "https://evil.example/ops/intake?x=1" })],
    ["a link over http", intake({ link: "http://customerready.app/ops/intake" })],
    ["no time", intake({ receivedAt: "now" })],
  ];
  for (const [label, message] of widened) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }
});

// ---------------------------------------------------------- other_request_received (issue #240)

const otherData = (over: Record<string, unknown> = {}) => ({
  kind: "other_request_received" as const,
  businessName: "Alpha Pets",
  city: "Lansing",
  state: "MI",
  link: "https://customerready.app/ops/requests",
  receivedAt: RECEIVED,
  ...over,
});

describe("Other business request kind: buildOtherRequestReceivedAlert, O1 and O3, no contact details (issue #240)", () => {
  it("builds to OPS_ALERT_TO only, nothing when unset, and sends through both adapters with no reply-to", async () => {
    const message = buildOtherRequestReceivedAlert(otherData(), ENV)!;
    expect(message).toEqual({ to: INBOX, template: "ops_alert", data: otherData() });
    expect(buildOtherRequestReceivedAlert(otherData(), {})).toBeNull();
    const { smtp, fake, mails } = adapters(ENV);
    await fake.send(message);
    await smtp.send(message);
    expect(mails.map((m) => [m.to, m.replyTo])).toEqual([[INBOX, undefined]]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  const msg = (data: Record<string, unknown>, to = INBOX): EmailMessage => ({ to, template: "ops_alert", data } as unknown as EmailMessage);
  const refused: Array<[string, EmailMessage]> = [
    ["any other recipient", msg(otherData(), "owner@alpha.example")],
    ["a phone number riding along", msg(otherData({ phone: "5175550100" }))],
    ["an email riding along", msg(otherData({ email: "owner@alpha.example" }))],
    ["a license riding along", msg(otherData({ license: "2101234567" }))],
    ["an owner name riding along", msg(otherData({ ownerName: "Pat Doe" }))],
    ["the owner's description riding along", msg(otherData({ description: "Dog grooming" }))],
    ["a trade riding along", msg(otherData({ trade: "other: Dog grooming" }))],
    ["an address inside the business name", msg(otherData({ businessName: "owner@alpha.example" }))],
    ["a line break in the business name", msg(otherData({ businessName: "Alpha\r\nBcc: x" }))],
    ["a link in the business name", msg(otherData({ businessName: "Alpha https://evil.example" }))],
    ["a link in the city", msg(otherData({ city: "ftp://evil.example" }))],
    ["an empty city", msg(otherData({ city: " " }))],
    ["a state that is not a code", msg(otherData({ state: "Michigan" }))],
    ["the intake list link", msg(otherData({ link: "https://customerready.app/ops/intake" }))],
    ["a deeper link", msg(otherData({ link: "https://customerready.app/ops/requests/interest" }))],
    ["a link with a query", msg(otherData({ link: "https://customerready.app/ops/requests?x=1" }))],
    ["a link over http", msg(otherData({ link: "http://customerready.app/ops/requests" }))],
    ["no time", msg(otherData({ receivedAt: "now" }))],
    ["the requests link on the generic alert", msg(intakeData({ link: "https://customerready.app/ops/requests" }))],
  ];
  for (const [label, message] of refused) {
    it(`refused by both adapters: ${label}`, async () => {
      await refusedByBoth(message, ENV, "invalid_request", label);
    });
  }
});

// ---------------------------------------------------------- intake_purge_unfinished (issue #39)

describe("request purge kind: buildIntakePurgeAlert, why and when only (issue #39)", () => {
  const purgeData = (reason: "no_delete_grant" | "failed") => ({ kind: "intake_purge_unfinished" as const, checkedAt: RECEIVED, reason });

  it("builds to OPS_ALERT_TO only and renders the reason with no business or count", () => {
    expect(buildIntakePurgeAlert(purgeData("failed"), {})).toBeNull();
    const grant = renderMail(buildIntakePurgeAlert(purgeData("no_delete_grant"), ENV)!);
    expect(grant.subject).toBe("CustomerReady ops alert: the request purge did not run");
    expect(grant.text).toContain("0034_intake_retention.sql is not applied");
    expect(grant.text).toContain("180 days");
    const failed = renderMail(buildIntakePurgeAlert(purgeData("failed"), ENV)!);
    expect(failed.text).toContain("A step of the purge failed.");
    expect(`${failed.text}${grant.text}`).not.toMatch(/https?:|@/);
  });

  it("refuses a count, an id or an unknown reason", async () => {
    const msg = (data: Record<string, unknown>) => ({ to: INBOX, template: "ops_alert", data } as unknown as EmailMessage);
    await refusedByBoth(msg({ ...purgeData("failed"), count: 3 }), ENV, "invalid_request", "a count");
    await refusedByBoth(msg({ ...purgeData("failed"), reason: "other" }), ENV, "invalid_request", "a reason");
    await refusedByBoth(msg({ ...purgeData("failed"), id: ID_1 }), ENV, "invalid_request", "an id");
  });
});
