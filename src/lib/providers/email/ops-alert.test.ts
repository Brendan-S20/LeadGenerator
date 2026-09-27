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
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { createTransport } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import { buildOpsAlert, OPS_ALERT_TO_ENV, opsAlertRecipient, requiresReplyTo, type EmailMessage, type OpsAlertData } from "./templates";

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
  const NAMES = /["'`]ops_alert["'`]|\bbuildOpsAlert\b|\bOPS_ALERT_TO\b|\bopsAlertRecipient\b/;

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
    expect(NAMES.test('const t = "ops_alert";')).toBe(true);
    expect(NAMES.test("const opsAlertCount = 1;")).toBe(false);
  });
});
