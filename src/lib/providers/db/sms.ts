import { createHash, randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { isValidInstant } from "./rules";

/**
 * Issue #12, ADR-0050: texting for a tenant's tracking number. The table
 * names, the lists and the field shapes are kept in step with
 * 0050_sms_text_back.sql (sms-migration.test.ts).
 *
 * Its own interface, not a member of `Db`, as the call tracking store. The
 * memory store is here; the postgres one is `sms-postgres.ts`, over 0050's
 * tables. 0050 is NOT APPLIED, so that store fails on missing tables until
 * Brendan approves and applies it, and the whole feature is behind
 * SMS_TEXT_BACK_LIVE, which is false.
 *
 * Tenant isolation: every read and write is keyed by the tenant's slug,
 * except `accountBySubaccount`, which an inbound webhook uses because it
 * arrives with no tenant. The row it finds carries its own slug and nothing
 * else is read with it. `spikeAlertsSince` is the one other cross-tenant read:
 * /ops lists every tenant's recent spike alerts (ops only, read only).
 *
 * Consent is append only. STOP and START are events in
 * `sms_consent_events`; the latest event for a tenant and phone decides. No
 * method deletes or rewrites one, so an opt-out can only be superseded by the
 * person texting START (or pressing 1 on a later call), never erased.
 */

export const SMS_ACCOUNTS_TABLE = "sms_accounts";
export const SMS_ACCOUNT_EVENTS_TABLE = "sms_account_events";
export const SMS_MESSAGES_TABLE = "sms_messages";
/** The most media files one message carries (Twilio's limit; 0079's check). */
export const SMS_MEDIA_MAX = 10;
export const SMS_CONSENT_TABLE = "sms_consent_events";
export const USAGE_ALERTS_TABLE = "usage_alerts";
export const USAGE_LEDGER_TABLE = "usage_ledger";

/**
 * A2P 10DLC registration, as data. Nothing in this build submits a brand or
 * a campaign; the status is what Twilio reported, set from /ops tooling in a
 * later change. Texts send only at `approved`.
 */
export const SMS_REGISTRATION_STATUSES = [
  "not_started",
  "subaccount_created",
  "brand_pending",
  "campaign_pending",
  "approved",
  "rejected",
  "closed",
] as const;
export type SmsRegistrationStatus = (typeof SMS_REGISTRATION_STATUSES)[number];

/** Whose mistake a rejection was. Only `customer` reaches the customer's bill (issue #12, $15 resubmit rule). */
export const REJECTION_FAULTS = ["ours", "customer"] as const;
export type RejectionFault = (typeof REJECTION_FAULTS)[number];

/** Teardown and setup steps, in the order they run. */
export const SMS_ACCOUNT_STEPS = [
  "subaccount_created",
  "profile_created",
  "brand_submitted",
  "messaging_service_created",
  "campaign_submitted",
  "number_bought",
  "number_attached",
  "number_released",
  "campaign_deactivated",
  "subaccount_closed",
  // 0082: the claim written before each create at the provider, and a claim freed by a refusal.
  "subaccount_requested",
  "profile_requested",
  "brand_requested",
  "messaging_service_requested",
  "campaign_requested",
  "number_requested",
  "request_refused",
] as const;
export type SmsAccountStep = (typeof SMS_ACCOUNT_STEPS)[number];

export const SMS_DIRECTIONS = ["inbound", "outbound"] as const;
export type SmsDirection = (typeof SMS_DIRECTIONS)[number];

/**
 * What a message is. `text_back` the one text after a missed call;
 * `reply` an owner's text from the inbox; `keyword_reply` our answer to STOP,
 * START or HELP; `inbound` a customer's text; `consent_request` the one text
 * asking a number typed into the quote form to confirm (0083).
 */
export const SMS_KINDS = ["inbound", "text_back", "reply", "keyword_reply", "consent_request"] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

/**
 * `opt_in_pending` is a ticked quote form box (0083): anyone can type any
 * number there, so it consents to nothing until that number answers YES. It
 * never outranks an opt in or an opt out (`latestConsent`).
 */
export const CONSENT_EVENTS = ["opt_in", "opt_out", "opt_in_pending"] as const;
export type ConsentEvent = (typeof CONSENT_EVENTS)[number];

/** Where a consent event came from. */
export const CONSENT_SOURCES = ["call_keypress", "keyword_stop", "keyword_start", "inbound_text", "quote_form"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export const USAGE_RESOURCES = ["texts", "call_minutes"] as const;
export type UsageResource = (typeof USAGE_RESOURCES)[number];

/** `owner_80` the owner's 80% notice, once per resource per period. `spike` the daily alert to support, once per resource per day. */
export const USAGE_ALERT_KINDS = ["owner_80", "spike"] as const;
export type UsageAlertKind = (typeof USAGE_ALERT_KINDS)[number];

/** Metering records. None of them is a Stripe call; billing them is #62's (approval: billing). */
export const LEDGER_KINDS = ["overage", "registration_one_time", "registration_monthly", "registration_resubmit", "extra_number"] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const E164_SHAPE = /^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/;
export const ACCOUNT_SID_SHAPE = /^AC[0-9a-f]{32}$/;
export const MESSAGE_SID_SHAPE = /^(SM|MM)[0-9a-f]{32}$/;
/** Twilio's own limit on a body. */
export const SMS_BODY_MAX = 1600;
export const TEMPLATE_MAX = 320;
export const REJECTION_REASON_MAX = 500;
/** A consent event's evidence: the words agreed to, or the person's own text. */
export const CONSENT_EVIDENCE_MAX = 1600;
export const SMS_READ_MAX = 5000;
/** A usage alert's period or day key: `2026-11` style period start date, or a day. */
export const ALERT_KEY_SHAPE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const LINE_ITEM_MAX = 64;
export const DISCRIMINATOR_MAX = 64;

export interface SmsAccountRow {
  readonly slug: string;
  /** The client's Twilio subaccount, or null before one exists. */
  readonly subaccountSid: string | null;
  readonly registrationStatus: SmsRegistrationStatus;
  readonly rejectionReason: string | null;
  readonly rejectionFault: RejectionFault | null;
  /** The owner's approved text-back wording; null means no text-back is offered. */
  readonly textBackTemplate: string | null;
  readonly templateApprovedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
}

export interface SmsAccountEventRow {
  readonly id: string;
  readonly slug: string;
  readonly step: SmsAccountStep;
  /** A Twilio identifier the step acted on (account, number or campaign SID); never a phone number. */
  readonly target: string;
  readonly at: string;
}

export interface SmsMessageRow {
  readonly id: string;
  readonly slug: string;
  readonly direction: SmsDirection;
  readonly kind: SmsKind;
  /** The customer's number in E.164: the sender of an inbound text, the recipient of an outbound one. */
  readonly counterpart: string;
  /** The tenant's number the text went through. */
  readonly businessNumber: string;
  readonly body: string;
  readonly segments: number;
  /** Media files on the message (0079). Absent or 0 is a plain text. */
  readonly mediaCount?: number;
  readonly providerSid: string | null;
  readonly at: string;
}

export interface ConsentEventRow {
  readonly id: string;
  readonly slug: string;
  readonly phone: string;
  readonly event: ConsentEvent;
  readonly source: ConsentSource;
  /**
   * The exact words: for a keypress, the consent text the caller heard
   * (`missedCallConsentText`); for STOP or START, the person's own text.
   */
  readonly evidence: string;
  /**
   * sha256 hex of the exact consent words the caller heard: set on a
   * `call_keypress` opt in written from 0076 on, null on every other event
   * and on older rows.
   */
  readonly promptVersion: string | null;
  readonly at: string;
}

export interface UsageAlertRow {
  readonly id: string;
  readonly slug: string;
  readonly resource: UsageResource;
  readonly kind: UsageAlertKind;
  /** The billing period's start date for `owner_80`, the business-local day for `spike`. */
  readonly key: string;
  readonly count: number;
  /** The included allowance (`owner_80`) or the recent daily average (`spike`). */
  readonly baseline: number;
  readonly at: string;
}

export interface UsageLedgerRow {
  readonly id: string;
  readonly slug: string;
  readonly kind: LedgerKind;
  /** The billing period's start date. */
  readonly periodKey: string;
  /** The plain customer-facing name. Never "Twilio" (billing-names.test.ts). */
  readonly lineItem: string;
  readonly units: number;
  readonly unitCents: number;
  readonly amountCents: number;
  /** False for a cost CustomerReady carries (a resubmit after our own mistake): recorded, never invoiced. */
  readonly billable: boolean;
  readonly at: string;
}

export interface NewMessage {
  readonly direction: SmsDirection;
  readonly kind: SmsKind;
  readonly counterpart: string;
  readonly businessNumber: string;
  readonly body: string;
  readonly segments: number;
  /** Media files on the message. Default 0. */
  readonly mediaCount?: number;
  readonly providerSid: string | null;
  readonly at: Date;
}

export interface SmsStore {
  account(slug: string): Promise<SmsAccountRow | null>;
  /** The live account a webhook's AccountSid names, whichever tenant holds it. Webhooks only. */
  accountBySubaccount(subaccountSid: string): Promise<SmsAccountRow | null>;
  /** The slug of every tenant whose account is not closed, in order. The teardown cron only. */
  openAccountSlugs(): Promise<string[]>;
  /** Creates the tenant's row with its subaccount. A second call for the same tenant is a conflict. */
  createAccount(slug: string, input: { readonly subaccountSid: string; readonly at: Date }): Promise<SmsAccountRow>;
  setRegistration(
    slug: string,
    input: { readonly status: SmsRegistrationStatus; readonly reason?: string | null; readonly fault?: RejectionFault | null; readonly at: Date },
  ): Promise<SmsAccountRow>;
  setTextBackTemplate(slug: string, input: { readonly template: string | null; readonly at: Date }): Promise<SmsAccountRow>;
  closeAccount(slug: string, at: Date): Promise<SmsAccountRow>;
  /** A repeated `*_requested` step and target for one tenant is a conflict: one run holds each claim (0082). */
  logStep(slug: string, input: { readonly step: SmsAccountStep; readonly target: string; readonly at: Date }): Promise<SmsAccountEventRow>;
  steps(slug: string): Promise<SmsAccountEventRow[]>;

  /** Appends one consent event. There is no delete or update. */
  appendConsent(
    slug: string,
    input: { readonly phone: string; readonly event: ConsentEvent; readonly source: ConsentSource; readonly evidence: string; readonly promptVersion?: string | null; readonly at: Date },
  ): Promise<ConsentEventRow>;
  /** The latest opt in or opt out for a tenant and phone; a pending one only when there is neither; null when none. */
  latestConsent(slug: string, phone: string): Promise<ConsentEventRow | null>;
  consentEvents(slug: string): Promise<ConsentEventRow[]>;

  /** A repeated provider SID returns the first row (Twilio retries a webhook). */
  recordMessage(slug: string, input: NewMessage): Promise<SmsMessageRow>;
  /** Newest first, at most SMS_READ_MAX. */
  messages(slug: string): Promise<SmsMessageRow[]>;

  /** Records an alert once: null when the same tenant, resource, kind and key already has one. */
  recordAlert(
    slug: string,
    input: { readonly resource: UsageResource; readonly kind: UsageAlertKind; readonly key: string; readonly count: number; readonly baseline: number; readonly at: Date },
  ): Promise<UsageAlertRow | null>;
  alerts(slug: string): Promise<UsageAlertRow[]>;
  /** Spike alerts (never owner_80) across every tenant fired at or after `since`, newest first, at most `limit`. /ops only. */
  spikeAlertsSince(since: Date, limit: number): Promise<UsageAlertRow[]>;

  /** Records one metering line once per tenant, period, kind and line item: a repeat returns the first. */
  recordLedger(
    slug: string,
    input: {
      readonly kind: LedgerKind;
      readonly periodKey: string;
      readonly lineItem: string;
      readonly units: number;
      readonly unitCents: number;
      readonly billable: boolean;
      readonly at: Date;
      /** Distinguishes two lines of the same kind in one period (a second resubmit). Default "". */
      readonly discriminator?: string;
    },
  ): Promise<UsageLedgerRow>;
  ledger(slug: string): Promise<UsageLedgerRow[]>;
}

function bad(op: string, why: string): DbError {
  return new DbError("invalid_request", op, {}, why);
}

export function instant(op: string, at: unknown): string {
  if (!(at instanceof Date) || !isValidInstant(at)) throw bad(op, "at must be a valid instant.");
  return at.toISOString();
}

function count(op: string, n: unknown, field: string): number {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw bad(op, `${field} must be a whole number, zero or more.`);
  return n;
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw bad(op, `${field} must be text.`);
  const t = value.trim();
  if (t.length < 1 || t.length > max || /[\0\r\n]/.test(t)) throw bad(op, `${field} is outside its allowed length.`);
  return t;
}

function evidenceOf(op: string, value: unknown): string {
  if (typeof value !== "string" || value.trim().length < 1 || value.length > CONSENT_EVIDENCE_MAX || value.includes("\0")) throw bad(op, "evidence is required.");
  return value;
}

function member<T extends string>(op: string, list: readonly T[], value: unknown, field: string): T {
  if (!(list as readonly unknown[]).includes(value)) throw bad(op, `${field} is not one of its values.`);
  return value as T;
}

export type RegistrationInput = Parameters<SmsStore["setRegistration"]>[1];
export type StepInput = Parameters<SmsStore["logStep"]>[1];
export type ConsentInput = Parameters<SmsStore["appendConsent"]>[1];
export type AlertInput = Parameters<SmsStore["recordAlert"]>[1];
export type LedgerInput = Parameters<SmsStore["recordLedger"]>[1];

/** Input checks shared by the memory and postgres stores: both refuse the same input before any write. */
export function checkCreateAccount(op: string, input: { readonly subaccountSid: string; readonly at: Date }) {
  if (typeof input.subaccountSid !== "string" || !ACCOUNT_SID_SHAPE.test(input.subaccountSid)) throw bad(op, "subaccountSid is not an account SID.");
  return { subaccountSid: input.subaccountSid, at: instant(op, input.at) };
}

export function checkRegistration(op: string, input: RegistrationInput) {
  const status = member(op, SMS_REGISTRATION_STATUSES, input.status, "status");
  const at = instant(op, input.at);
  const rejected = status === "rejected";
  const reason = rejected ? oneLine(op, input.reason, "reason", REJECTION_REASON_MAX) : null;
  const fault = rejected ? member(op, REJECTION_FAULTS, input.fault, "fault") : null;
  return { status, reason, fault, at };
}

export function checkTemplate(op: string, input: { readonly template: string | null; readonly at: Date }) {
  const at = instant(op, input.at);
  const template = input.template === null ? null : oneLine(op, input.template, "template", TEMPLATE_MAX);
  return { template, at };
}

export function checkStep(op: string, input: StepInput) {
  const step = member(op, SMS_ACCOUNT_STEPS, input.step, "step");
  const target = oneLine(op, input.target, "target", 64);
  if (E164_SHAPE.test(target)) throw bad(op, "a step names a Twilio identifier, never a phone number.");
  return { step, target, at: instant(op, input.at) };
}

export const PROMPT_VERSION_SHAPE = /^[0-9a-f]{64}$/;

/** The version a consent event records: sha256 hex of the exact words. */
export const consentPromptVersion = (words: string): string => createHash("sha256").update(words).digest("hex");

export function checkConsent(op: string, input: ConsentInput) {
  if (typeof input.phone !== "string" || !E164_SHAPE.test(input.phone)) throw bad(op, "phone is not a US number.");
  // The migration keeps the column nullable (old rows have none); the rule lives here.
  const version = input.promptVersion ?? null;
  // An opt in we asked for carries the version of the words shown or heard.
  if ((input.source === "quote_form") !== (input.event === "opt_in_pending")) throw bad(op, "a quote form tick is pending, and only that is.");
  const prompted = (input.source === "call_keypress" && input.event === "opt_in") || input.source === "quote_form";
  if (version !== null && (typeof version !== "string" || !PROMPT_VERSION_SHAPE.test(version))) throw bad(op, "promptVersion is not a sha256 hex.");
  if (prompted && version === null) throw bad(op, "a keypress or form opt in needs the promptVersion of the words.");
  if (!prompted && version !== null) throw bad(op, "only a keypress or form opt in carries a promptVersion.");
  return {
    phone: input.phone,
    event: member(op, CONSENT_EVENTS, input.event, "event"),
    source: member(op, CONSENT_SOURCES, input.source, "source"),
    evidence: evidenceOf(op, input.evidence),
    promptVersion: version,
    at: instant(op, input.at),
  };
}

export function checkMessage(op: string, input: NewMessage) {
  const direction = member(op, SMS_DIRECTIONS, input.direction, "direction");
  const kind = member(op, SMS_KINDS, input.kind, "kind");
  if ((direction === "inbound") !== (kind === "inbound")) throw bad(op, "an inbound text is the only inbound kind.");
  if (typeof input.counterpart !== "string" || typeof input.businessNumber !== "string" || !E164_SHAPE.test(input.counterpart) || !E164_SHAPE.test(input.businessNumber)) {
    throw bad(op, "numbers must be US E.164.");
  }
  if (typeof input.body !== "string" || input.body.length > SMS_BODY_MAX) throw bad(op, "body is too long.");
  const segments = count(op, input.segments, "segments");
  const mediaCount = count(op, input.mediaCount ?? 0, "mediaCount");
  if (mediaCount > SMS_MEDIA_MAX) throw bad(op, "mediaCount is too large.");
  if (input.providerSid !== null && (typeof input.providerSid !== "string" || !MESSAGE_SID_SHAPE.test(input.providerSid))) throw bad(op, "providerSid is not a message SID.");
  const at = instant(op, input.at);
  return { direction, kind, counterpart: input.counterpart, businessNumber: input.businessNumber, body: input.body, segments, mediaCount, providerSid: input.providerSid, at };
}

export function checkAlert(op: string, input: AlertInput) {
  const resource = member(op, USAGE_RESOURCES, input.resource, "resource");
  const kind = member(op, USAGE_ALERT_KINDS, input.kind, "kind");
  if (typeof input.key !== "string" || !ALERT_KEY_SHAPE.test(input.key)) throw bad(op, "key is not a date.");
  const n = count(op, input.count, "count");
  if (typeof input.baseline !== "number" || !Number.isFinite(input.baseline) || input.baseline < 0) throw bad(op, "baseline must be zero or more.");
  return { resource, kind, key: input.key, count: n, baseline: input.baseline, at: instant(op, input.at) };
}

export function checkLedger(op: string, input: LedgerInput) {
  const kind = member(op, LEDGER_KINDS, input.kind, "kind");
  if (typeof input.periodKey !== "string" || !ALERT_KEY_SHAPE.test(input.periodKey)) throw bad(op, "periodKey is not a date.");
  const lineItem = oneLine(op, input.lineItem, "lineItem", LINE_ITEM_MAX);
  if (/twilio/i.test(lineItem)) throw bad(op, "a line item never names the provider.");
  const units = count(op, input.units, "units");
  const unitCents = count(op, input.unitCents, "unitCents");
  const at = instant(op, input.at);
  const discriminator = input.discriminator ?? "";
  if (typeof discriminator !== "string" || discriminator.length > DISCRIMINATOR_MAX) throw bad(op, "discriminator is too long.");
  return { kind, periodKey: input.periodKey, lineItem, units, unitCents, amountCents: units * unitCents, billable: input.billable === true, at, discriminator };
}

/** In memory, for tests and files mode. A local server forgets it on restart. */
export function memorySms(): SmsStore & {
  readonly accounts: SmsAccountRow[];
  readonly accountEvents: SmsAccountEventRow[];
  readonly messageRows: SmsMessageRow[];
  readonly consentRows: ConsentEventRow[];
  readonly alertRows: UsageAlertRow[];
  readonly ledgerRows: Array<UsageLedgerRow & { readonly discriminator: string }>;
} {
  const accounts: SmsAccountRow[] = [];
  const accountEvents: SmsAccountEventRow[] = [];
  const messageRows: SmsMessageRow[] = [];
  const consentRows: ConsentEventRow[] = [];
  const alertRows: UsageAlertRow[] = [];
  const ledgerRows: Array<UsageLedgerRow & { readonly discriminator: string }> = [];

  const live = (op: string, slug: string) => {
    const i = accounts.findIndex((a) => a.slug === slug);
    if (i < 0) throw new DbError("not_found", op, {}, "No texting account for that tenant.");
    return i;
  };
  const newestFirst = <T extends { at: string }>(rows: T[]) => [...rows].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return {
    accounts,
    accountEvents,
    messageRows,
    consentRows,
    alertRows,
    ledgerRows,
    async account(slug) {
      return accounts.find((a) => a.slug === slug) ?? null;
    },
    async openAccountSlugs() {
      return accounts.filter((a) => a.closedAt === null).map((a) => a.slug).sort();
    },
    async accountBySubaccount(sid) {
      return accounts.find((a) => a.subaccountSid === sid && a.closedAt === null) ?? null;
    },
    async createAccount(slug, input) {
      const op = "sms.createAccount";
      const { subaccountSid, at } = checkCreateAccount(op, input);
      if (accounts.some((a) => a.slug === slug)) throw new DbError("conflict", op, {}, "The tenant already has a texting account.");
      if (accounts.some((a) => a.subaccountSid === subaccountSid)) throw new DbError("conflict", op, {}, "That subaccount is already recorded.");
      const row: SmsAccountRow = {
        slug,
        subaccountSid,
        registrationStatus: "subaccount_created",
        rejectionReason: null,
        rejectionFault: null,
        textBackTemplate: null,
        templateApprovedAt: null,
        createdAt: at,
        updatedAt: at,
        closedAt: null,
      };
      accounts.push(row);
      return row;
    },
    async setRegistration(slug, input) {
      const op = "sms.setRegistration";
      const i = live(op, slug);
      const { status, reason, fault, at } = checkRegistration(op, input);
      const next: SmsAccountRow = { ...accounts[i]!, registrationStatus: status, rejectionReason: reason, rejectionFault: fault, updatedAt: at };
      accounts[i] = next;
      return next;
    },
    async setTextBackTemplate(slug, input) {
      const op = "sms.setTextBackTemplate";
      const i = live(op, slug);
      const { template, at } = checkTemplate(op, input);
      const next: SmsAccountRow = { ...accounts[i]!, textBackTemplate: template, templateApprovedAt: template === null ? null : at, updatedAt: at };
      accounts[i] = next;
      return next;
    },
    async closeAccount(slug, when) {
      const op = "sms.closeAccount";
      const i = live(op, slug);
      const at = instant(op, when);
      const next: SmsAccountRow = { ...accounts[i]!, registrationStatus: "closed", closedAt: accounts[i]!.closedAt ?? at, updatedAt: at };
      accounts[i] = next;
      return next;
    },
    async logStep(slug, input) {
      const op = "sms.logStep";
      const row: SmsAccountEventRow = { id: randomUUID(), slug, ...checkStep(op, input) };
      if (row.step.endsWith("_requested") && accountEvents.some((e) => e.slug === slug && e.step === row.step && e.target === row.target)) {
        throw new DbError("conflict", op, {}, "Another run holds that claim.");
      }
      accountEvents.push(row);
      return row;
    },
    async steps(slug) {
      return accountEvents.filter((e) => e.slug === slug);
    },
    async appendConsent(slug, input) {
      const op = "sms.appendConsent";
      const row: ConsentEventRow = { id: randomUUID(), slug, ...checkConsent(op, input) };
      if (row.event === "opt_in_pending" && consentRows.some((r) => r.slug === slug && r.phone === row.phone && r.event === "opt_in_pending")) {
        throw new DbError("conflict", op, {}, "That number was already asked to confirm.");
      }
      consentRows.push(row);
      return row;
    },
    async latestConsent(slug, phone) {
      let latest: ConsentEventRow | null = null;
      let pending: ConsentEventRow | null = null;
      for (const r of consentRows) {
        if (r.slug !== slug || r.phone !== phone) continue;
        if (r.event === "opt_in_pending") pending = r;
        else if (latest === null || r.at >= latest.at) latest = r;
      }
      return latest ?? pending;
    },
    async consentEvents(slug) {
      return consentRows.filter((r) => r.slug === slug);
    },
    async recordMessage(slug, input) {
      const op = "sms.recordMessage";
      const m = checkMessage(op, input);
      if (m.providerSid !== null) {
        const existing = messageRows.find((r) => r.providerSid === m.providerSid);
        // A SID is the provider's and unique across tenants; another tenant's row is never answered.
        if (existing && existing.slug !== slug) throw new DbError("conflict", op, {}, "That message SID is recorded for another tenant.");
        if (existing) return existing;
      }
      const row: SmsMessageRow = { id: randomUUID(), slug, ...m };
      messageRows.push(row);
      return row;
    },
    async messages(slug) {
      return newestFirst(messageRows.filter((m) => m.slug === slug)).slice(0, SMS_READ_MAX);
    },
    async recordAlert(slug, input) {
      const a = checkAlert("sms.recordAlert", input);
      if (alertRows.some((r) => r.slug === slug && r.resource === a.resource && r.kind === a.kind && r.key === a.key)) return null;
      const row: UsageAlertRow = { id: randomUUID(), slug, ...a };
      alertRows.push(row);
      return row;
    },
    async alerts(slug) {
      return newestFirst(alertRows.filter((a) => a.slug === slug));
    },
    async spikeAlertsSince(since, limit) {
      const from = since.toISOString();
      return newestFirst(alertRows.filter((a) => a.kind === "spike" && a.at >= from)).slice(0, Math.max(0, limit));
    },
    async recordLedger(slug, input) {
      const l = checkLedger("sms.recordLedger", input);
      const existing = ledgerRows.find((r) => r.slug === slug && r.periodKey === l.periodKey && r.kind === l.kind && r.lineItem === l.lineItem && r.discriminator === l.discriminator);
      if (existing) return existing;
      const row = { id: randomUUID(), slug, ...l };
      ledgerRows.push(row);
      return row;
    },
    async ledger(slug) {
      return ledgerRows.filter((r) => r.slug === slug);
    },
  };
}
