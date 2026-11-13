import { transactionalSenderStatusOf } from "@/lib/providers/email/sender-status";
import { opsAlertRecipient } from "@/lib/providers/email/templates";
import { CRON_SECRET_ENV } from "./unnotified-alert";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { leadFormConfig } from "@/app/_lib/leads/config";
import { startFormServesNow } from "@/app/_lib/intake/serve";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { DIRECTORY_LIVE, LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";

/**
 * Service health for the top of the overview (issue #168, item 4): three
 * rows, each with a plain status and what to do. Reads the environment and
 * the code flags; sends nothing, writes nothing, and never reads a store.
 *
 * The rule the panel exists for: a broken thing shows as a problem, never as
 * a zero. An unset OPS_ALERT_TO used to sit under "0 open" in the
 * needs-attention queue; here it is the first row.
 *
 * The forms row lists every form a visitor can see on the product surface
 * and the served sites, and whether it delivers. A form that does not
 * deliver and is not hidden or marked unavailable on its own page is a
 * problem (item 5). The claim form is the one case today: with no
 * transactional sender it still renders, and the visitor learns that the
 * sign-in link cannot send only after submitting.
 */

export type HealthStatus = "ok" | "problem" | "dev";

export const HEALTH_STATUS_LABEL: Readonly<Record<HealthStatus, string>> = {
  ok: "Working",
  problem: "Problem",
  dev: "Development only",
};

export type FormDelivery = "delivers" | "unavailable_marked" | "hidden" | "problem";

export const FORM_DELIVERY_LABEL: Readonly<Record<FormDelivery, string>> = {
  delivers: "Delivers",
  unavailable_marked: "Unavailable, marked on the page",
  hidden: "Not shown",
  problem: "Shown but does not deliver",
};

export interface FormItem {
  readonly name: string;
  /** Where a visitor meets it. A path, or "every published site". */
  readonly where: string;
  readonly delivery: FormDelivery;
  /** What it does now, in a sentence. */
  readonly detail: string;
}

export interface HealthRow {
  readonly id: "alerts" | "email" | "forms";
  readonly title: string;
  readonly status: HealthStatus;
  /** What is true now. */
  readonly summary: string;
  /** What to do, or null when nothing is needed. */
  readonly action: string | null;
  /** The forms row only. */
  readonly forms?: readonly FormItem[];
}

export interface ServiceHealthView {
  readonly rows: readonly HealthRow[];
  readonly problems: number;
}

export type SenderKind = "smtp" | "resend" | "dev_outbox" | "invalid" | "none";

export interface HealthInput {
  readonly backend: DataBackend;
  /** OPS_ALERT_TO holds one address. */
  readonly alertRecipient: boolean;
  readonly cronSecret: boolean;
  readonly sender: SenderKind;
  /** The reason the sender config (the switch, Resend or SMTP) is invalid, when it is. */
  readonly senderReason?: string;
  /** `/start` serves on this process. */
  readonly startFormServes: boolean;
  /** `START_FORM_LIVE`: the landing waitlist form is retired. */
  readonly startFormLive: boolean;
  /** The quote form on published sites takes requests (`leadFormConfig`). */
  readonly leadFormEnabled: boolean;
  readonly leadCaptureLive: boolean;
  readonly directoryLive: boolean;
}

const SMTP_VARS = "NORTHLIGHT_SMTP_HOST, PORT, SECURE, USER, PASS and FROM";

function alertsRow(input: HealthInput): HealthRow {
  const title = "Operator alert delivery";
  if (!input.alertRecipient) {
    return {
      id: "alerts",
      title,
      status: "problem",
      summary: "OPS_ALERT_TO is not set. New /start requests and the 36-hour late-notice check cannot email you; they show only on this page.",
      action: "Set OPS_ALERT_TO to one address you read, in the Vercel project's server environment (docs/12-go-live.md, 3e).",
    };
  }
  if (input.sender === "none" || input.sender === "invalid") {
    return {
      id: "alerts",
      title,
      status: "problem",
      summary: "OPS_ALERT_TO is set, but there is no transactional sender, so no alert can send.",
      action: `Fix the transactional email row below: set ${SMTP_VARS}.`,
    };
  }
  if (!input.cronSecret) {
    return {
      id: "alerts",
      title,
      status: "problem",
      summary: "Alerts can send, but CRON_SECRET is not set, so the 6-hourly late-notice check refuses every run.",
      action: "Set CRON_SECRET to a long random string in the Vercel project's server environment.",
    };
  }
  return {
    id: "alerts",
    title,
    status: input.sender === "dev_outbox" ? "dev" : "ok",
    summary:
      input.sender === "dev_outbox"
        ? "Alerts go to OPS_ALERT_TO through the development outbox: written to a file, not delivered."
        : "Alerts go to OPS_ALERT_TO. The 6-hourly late-notice check runs.",
    action: null,
  };
}

function emailRow(input: HealthInput): HealthRow {
  const title = "Transactional email";
  switch (input.sender) {
    case "smtp":
      return { id: "email", title, status: "ok", summary: "SMTP is configured. Sign-in links, receipts and customer notices send.", action: null };
    case "resend":
      return { id: "email", title, status: "ok", summary: "Resend is configured. Sign-in links, receipts and customer notices send through Resend.", action: null };
    case "invalid":
      return {
        id: "email",
        title,
        status: "problem",
        summary: `${input.senderReason ?? "SMTP is partly configured"}. Nothing sends until it is complete: no sign-in links, receipts or notices.`,
        action: `Set TRANSACTIONAL_EMAIL_PROVIDER to smtp (or unset it) with all of ${SMTP_VARS} together, or to resend with RESEND_API_KEY.`,
      };
    case "none":
      return {
        id: "email",
        title,
        status: "problem",
        summary: "No transactional sender. Sign-in links, receipts and customer notices cannot send on this deployment.",
        action: `Set ${SMTP_VARS} for the Workspace mailbox on the product domain (.env.example).`,
      };
    case "dev_outbox":
      return {
        id: "email",
        title,
        status: "dev",
        summary: "Development outbox (files mode). Mail is written to data/outbox and read on /ops/outbox; nothing is delivered.",
        action: null,
      };
  }
}

/** Every form a visitor can see today, and what it does. */
export function customerForms(input: HealthInput): FormItem[] {
  const startForm: FormItem = input.startFormServes
    ? {
        name: "Request your site",
        where: "/start",
        delivery: "delivers",
        detail: "Stores the request for /ops/intake and emails the new-request alert to OPS_ALERT_TO (see the alert row).",
      }
    : {
        name: "Request your site",
        where: "/start",
        delivery: "hidden",
        detail: "The page answers 404 on this deployment (START_FORM_LIVE, the privacy page, or the backend).",
      };
  const waitlist: FormItem = input.startFormLive
    ? { name: "Landing waitlist form", where: "/", delivery: "hidden", detail: "Retired: the landing links to /start and /api/interest answers 410." }
    : { name: "Landing waitlist form", where: "/", delivery: "delivers", detail: "Stores the submission for /ops/interest." };
  const quote: FormItem = input.leadFormEnabled
    ? {
        name: "Quote request form",
        where: "every published site",
        delivery: "delivers",
        detail: "Stores the request and emails the owner (LEAD_FORM_ENABLED).",
      }
    : {
        name: "Quote request form",
        where: "every published site",
        delivery: "unavailable_marked",
        detail: `Shown with "This form is not taking requests right now." and a disabled fieldset (${
          input.leadCaptureLive ? "LEAD_FORM_ENABLED unset or LEAD_FORM_SECRET short" : "LEAD_CAPTURE_LIVE is false in code"
        }).`,
      };
  const claim: FormItem =
    input.sender === "smtp" || input.sender === "resend" || input.sender === "dev_outbox"
      ? { name: "Claim sign-in form", where: "/claim/<slug> (share link only)", delivery: "delivers", detail: "Emails a sign-in link to the address on the share link's record." }
      : {
          name: "Claim sign-in form",
          where: "/claim/<slug> (share link only)",
          delivery: "problem",
          detail: "Renders, but with no transactional sender the sign-in link cannot send; the visitor sees that only after submitting.",
        };
  const takedown: FormItem = {
    name: "Take-down request",
    where: "/takedown/<slug>",
    delivery: "delivers",
    detail: "Stores the request for /ops/takedowns. No email is sent.",
  };
  const samples: FormItem = {
    name: "Sample site forms",
    where: "/samples",
    delivery: "unavailable_marked",
    detail: 'Inert by rule (SG6): "This is a sample. Nothing you type here is sent."',
  };
  const directory: FormItem = input.directoryLive
    ? { name: "Directory search", where: "/pros", delivery: "delivers", detail: "A GET search over published sites." }
    : { name: "Directory search", where: "/pros", delivery: "hidden", detail: "The directory answers 404 while DIRECTORY_LIVE is false." };
  return [startForm, waitlist, quote, claim, takedown, samples, directory];
}

function formsRow(input: HealthInput): HealthRow {
  const forms = customerForms(input);
  const count = (d: FormDelivery) => forms.filter((f) => f.delivery === d).length;
  const problems = forms.filter((f) => f.delivery === "problem");
  const summary = `${count("delivers")} deliver, ${count("unavailable_marked")} marked unavailable on their page, ${count("hidden")} not shown.`;
  if (problems.length > 0) {
    return {
      id: "forms",
      title: "Customer forms",
      status: "problem",
      summary: `${problems.map((f) => f.name).join(", ")}: shown but does not deliver. ${summary}`,
      action: "Hide it or mark it unavailable until it delivers; the table lists what each form needs.",
      forms,
    };
  }
  return { id: "forms", title: "Customer forms", status: "ok", summary, action: null, forms };
}

/** Pure: the three rows from an input a test can build. */
export function serviceHealth(input: HealthInput): ServiceHealthView {
  const rows = [alertsRow(input), emailRow(input), formsRow(input)];
  return { rows, problems: rows.filter((r) => r.status === "problem").length };
}

export type HealthEnv = Readonly<Record<string, string | undefined>>;

/** What the sender selector would pick for this env (`transactionalEmailFromEnv`), as a kind. */
export function senderKindOf(env: HealthEnv, backend: DataBackend): { kind: SenderKind; reason?: string } {
  const status = transactionalSenderStatusOf(env);
  if (status.kind === "smtp" || status.kind === "resend") return { kind: status.kind };
  if (status.kind === "invalid") return { kind: "invalid", reason: status.reason };
  return { kind: backend === "postgres" ? "none" : "dev_outbox" };
}

export function healthInputFromEnv(env: HealthEnv = process.env, backend: DataBackend = selectDataBackend()): HealthInput {
  const sender = senderKindOf(env, backend);
  return {
    backend,
    alertRecipient: opsAlertRecipient(env) !== null,
    cronSecret: (env[CRON_SECRET_ENV]?.trim() ?? "") !== "",
    sender: sender.kind,
    ...(sender.reason !== undefined ? { senderReason: sender.reason } : {}),
    startFormServes: startFormServesNow(),
    startFormLive: START_FORM_LIVE,
    leadFormEnabled: leadFormConfig(env).enabled,
    leadCaptureLive: LEAD_CAPTURE_LIVE,
    directoryLive: DIRECTORY_LIVE,
  };
}

export function serviceHealthFromEnv(env: HealthEnv = process.env): ServiceHealthView {
  return serviceHealth(healthInputFromEnv(env));
}
