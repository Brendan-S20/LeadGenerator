import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import { E164_SHAPE } from "./call-tracking";

/**
 * Issue #68, ADR-0052: owner text alerts for new requests. Table names, lists
 * and shapes are kept in step with 0052_growth_sms_alerts.sql
 * (growth-sms-migration.test.ts).
 *
 * Its own interface, as the call tracking store (0049). The memory store is
 * here; the postgres one is `growth-sms-postgres.ts`, over 0052's tables.
 * 0052 is NOT APPLIED, so that store fails on missing tables until Brendan
 * approves and applies it, and the whole feature is behind
 * GROWTH_SMS_ALERTS_LIVE, which is false.
 *
 * Consent: the owner's consent to get texts from CustomerReady. A
 * `consent_grants` row of class `sms_owner_alerts` with the exact words, and
 * an `action_log` row naming it, for every opt in, opt out, STOP and START.
 * The number, the version hash of the words, the time and the IP sit on the
 * owner's settings row beside the grant.
 *
 * The missed-call "press 1" text and its caller consent are #158's, not here.
 *
 * Tenant isolation: every read and write is keyed by the tenant's slug but
 * `settingsByMobile` (an owner's STOP arrives with only a phone number).
 */

export const OWNER_ALERT_SETTINGS_TABLE = "owner_alert_settings";
export const OWNER_ALERT_LOG_TABLE = "owner_alert_log";

/** The owner's consent to alert texts. Not a Google action class (the `call_recording` precedent). */
export const OWNER_ALERTS_CLASS = "sms_owner_alerts" as const;
/** A START text from the owner's phone: the one grant method beside `portal_toggle` this class takes. */
export const SMS_KEYWORD_METHOD = "sms_keyword" as const;
export const OWNER_ALERT_GRANT_METHODS = ["portal_toggle", SMS_KEYWORD_METHOD] as const;
export type OwnerAlertGrantMethod = (typeof OWNER_ALERT_GRANT_METHODS)[number];

export type GrowthSmsClass = typeof OWNER_ALERTS_CLASS;

export const OPT_IN_ACTION = "owner_alerts.opt_in";
export const OPT_OUT_ACTION = "owner_alerts.opt_out";
export type OwnerAlertActionName = typeof OPT_IN_ACTION | typeof OPT_OUT_ACTION;

/** How alerts were turned off. */
export const STOP_VIAS = ["account", "sms_stop"] as const;
export type StopVia = (typeof STOP_VIAS)[number];

/**
 * What an alert row is for. The first three are the issue's triggers; the
 * confirmation is the text sent on opt in, and does not count toward the cap.
 */
export const ALERT_TRIGGERS = ["missed_call", "inbound_text", "form", "opt_in_confirmation"] as const;
export type AlertTrigger = (typeof ALERT_TRIGGERS)[number];
export const REQUEST_TRIGGERS: readonly AlertTrigger[] = ["missed_call", "inbound_text", "form"];

export const SEND_STATUSES = ["sent", "skipped", "failed"] as const;
export type SendStatus = (typeof SEND_STATUSES)[number];
/** An alert row is claimed `pending` before anything is decided or sent, so two callbacks for one call never both send. */
export const ALERT_STATUSES = ["pending", ...SEND_STATUSES] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export const ALERT_SKIP_REASONS = ["not_opted_in", "repeat_caller", "daily_cap", "campaign_not_approved"] as const;
export type AlertSkipReason = (typeof ALERT_SKIP_REASONS)[number];


export const VERSION_SHAPE = /^[0-9a-f]{64}$/;
export const MESSAGE_SID_SHAPE = /^SM[0-9a-f]{32}$/;
export const LOCAL_DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
export const CONSENT_EVIDENCE_MAX = 2000;
export const ACTOR_MAX = 128;
export const IP_MAX = 64;
export const TRIGGER_REF_MAX = 128;

export interface OwnerAlertGrant {
  readonly id: string;
  readonly slug: string;
  readonly class: GrowthSmsClass;
  readonly grantedBy: string;
  readonly grantedAt: string;
  readonly method: OwnerAlertGrantMethod;
  /** The exact words the owner agreed to, or the keyword received. */
  readonly evidence: string;
  readonly revokedAt: string | null;
}

export interface OwnerAlertActionRow {
  readonly id: string;
  readonly slug: string;
  readonly consentGrantId: string;
  readonly class: GrowthSmsClass;
  readonly action: OwnerAlertActionName;
  /** The owner's mobile number the action concerned. */
  readonly target: string;
  readonly payload: { readonly via: string };
  readonly performedAt: string;
}

export interface OwnerAlertSetting {
  readonly slug: string;
  /** The owner's mobile, E.164. Kept after opt out so /account can show it and START can find it. */
  readonly mobile: string;
  readonly enabled: boolean;
  /** The live grant while enabled; null while off. */
  readonly consentGrantId: string | null;
  /** SHA-256 of the words agreed to (hex). */
  readonly consentVersion: string;
  /** The IP the /account opt in came from; null for a START text. */
  readonly consentIp: string | null;
  readonly consentedAt: string;
  readonly stoppedAt: string | null;
  readonly stopVia: StopVia | null;
}

export interface OwnerAlertLogRow {
  readonly id: string;
  readonly slug: string;
  readonly trigger: AlertTrigger;
  /** The call SID, message SID, form request id or grant id the alert is about. Unique per tenant and trigger. */
  readonly triggerRef: string;
  /** The customer's number in the alert, or null. */
  readonly caller: string | null;
  readonly status: AlertStatus;
  readonly skipReason: AlertSkipReason | null;
  /** The grant the send relied on. Required on every sent row. */
  readonly consentGrantId: string | null;
  readonly providerMessageSid: string | null;
  /** The business's local date when the alert was considered, for the daily cap. */
  readonly localDay: string;
  readonly createdAt: string;
}

export interface OptInInput {
  readonly mobile: string;
  readonly by: string;
  readonly method: OwnerAlertGrantMethod;
  readonly evidence: string;
  readonly version: string;
  readonly ip: string | null;
  readonly at: Date;
}

export interface AlertClaim {
  readonly trigger: AlertTrigger;
  readonly triggerRef: string;
  readonly caller: string | null;
  readonly localDay: string;
  readonly at: Date;
}

export type AlertFinish =
  | { readonly status: "sent"; readonly consentGrantId: string; readonly providerMessageSid: string }
  | { readonly status: "skipped"; readonly skipReason: AlertSkipReason }
  | { readonly status: "failed"; readonly consentGrantId: string | null };

export interface GrowthSmsStore {
  settings(slug: string): Promise<OwnerAlertSetting | null>;
  /** Every tenant whose owner registered this mobile (an owner may run two businesses). STOP and START only. */
  settingsByMobile(mobile: string): Promise<OwnerAlertSetting[]>;
  /**
   * Turns alerts on: revokes any live grant, writes a new `sms_owner_alerts`
   * grant and an `owner_alerts.opt_in` action_log row naming it, and points
   * the settings row at it. One call, so no alert sends without a live grant
   * and no grant change goes unlogged.
   */
  optIn(slug: string, input: OptInInput): Promise<{ setting: OwnerAlertSetting; grant: OwnerAlertGrant; action: OwnerAlertActionRow }>;
  /** Turns alerts off: revokes the live grant and logs that against it. Null when already off. */
  optOut(slug: string, input: { by: string; via: StopVia; at: Date }): Promise<{ setting: OwnerAlertSetting; action: OwnerAlertActionRow } | null>;
  grants(slug: string): Promise<OwnerAlertGrant[]>;
  actions(slug: string): Promise<OwnerAlertActionRow[]>;
  /** Claims the one row for a tenant, trigger and ref, `pending`. A second claim answers `duplicate` with the first row. */
  claimAlert(slug: string, input: AlertClaim): Promise<{ row: OwnerAlertLogRow; duplicate: boolean }>;
  /** Settles a pending row once. A settled row is never changed again. */
  finishAlert(slug: string, id: string, outcome: AlertFinish): Promise<OwnerAlertLogRow>;
  alerts(slug: string): Promise<OwnerAlertLogRow[]>;
}

function bad(op: string, why: string): DbError {
  return new DbError("invalid_request", op, {}, why);
}

function instant(op: string, at: unknown): string {
  if (!(at instanceof Date) || !isValidInstant(at)) throw bad(op, "at must be a valid instant.");
  return at.toISOString();
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw bad(op, `${field} must be text.`);
  const t = value.trim();
  if (t.length < 1 || t.length > max || /[\0\r\n]/.test(t)) throw bad(op, `${field} is outside its allowed length.`);
  return t;
}

function e164OrNull(op: string, value: string | null): string | null {
  if (value === null) return null;
  if (!E164_SHAPE.test(value)) throw bad(op, "number is not a US number.");
  return value;
}

/** The opt-in checks both stores run before writing anything. */
export function checkOptIn(op: string, input: OptInInput): { by: string; ip: string | null; at: string } {
  if (!E164_SHAPE.test(input.mobile)) throw bad(op, "mobile is not a US number.");
  if (!(OWNER_ALERT_GRANT_METHODS as readonly string[]).includes(input.method)) throw bad(op, "method is not allowed for this class.");
  if (!VERSION_SHAPE.test(input.version)) throw bad(op, "version is not a SHA-256 hex digest.");
  if (typeof input.evidence !== "string" || input.evidence.trim().length < 1 || input.evidence.length > CONSENT_EVIDENCE_MAX) throw bad(op, "evidence is required.");
  const by = oneLine(op, input.by, "by", ACTOR_MAX);
  const ip = input.ip === null ? null : oneLine(op, input.ip, "ip", IP_MAX);
  return { by, ip, at: instant(op, input.at) };
}

/** The opt-out checks both stores run before writing anything. */
export function checkOptOut(op: string, input: { by: string; via: StopVia; at: Date }): { at: string } {
  if (!(STOP_VIAS as readonly string[]).includes(input.via)) throw bad(op, "via is not a stop route.");
  oneLine(op, input.by, "by", ACTOR_MAX);
  return { at: instant(op, input.at) };
}

/** The claim checks both stores run before writing anything. */
export function checkClaim(op: string, input: AlertClaim): { ref: string; caller: string | null; at: string } {
  if (!(ALERT_TRIGGERS as readonly string[]).includes(input.trigger)) throw bad(op, "trigger is not a trigger.");
  const ref = oneLine(op, input.triggerRef, "triggerRef", TRIGGER_REF_MAX);
  if (!LOCAL_DAY_SHAPE.test(input.localDay)) throw bad(op, "localDay is not a date.");
  const caller = e164OrNull(op, input.caller);
  return { ref, caller, at: instant(op, input.at) };
}

/** The settle checks both stores run before writing anything. */
export function checkFinish(op: string, outcome: AlertFinish): void {
  if (outcome.status === "sent") {
    if (!outcome.consentGrantId || !MESSAGE_SID_SHAPE.test(outcome.providerMessageSid)) {
      throw new DbError("constraint", op, {}, "a sent alert names its grant and message SID");
    }
  } else if (outcome.status === "skipped") {
    if (!(ALERT_SKIP_REASONS as readonly string[]).includes(outcome.skipReason)) throw bad(op, "a skipped alert names its reason.");
  }
}

/** In memory, for tests and files mode. A local server forgets it on restart. */
export function memoryGrowthSms(): GrowthSmsStore & {
  readonly settingRows: OwnerAlertSetting[];
  readonly grantRows: OwnerAlertGrant[];
  readonly log: OwnerAlertActionRow[];
  readonly alertRows: OwnerAlertLogRow[];
} {
  const settingRows: OwnerAlertSetting[] = [];
  const grantRows: OwnerAlertGrant[] = [];
  const log: OwnerAlertActionRow[] = [];
  const alertRows: OwnerAlertLogRow[] = [];

  const putSetting = (row: OwnerAlertSetting) => {
    const i = settingRows.findIndex((s) => s.slug === row.slug);
    if (i >= 0) settingRows[i] = row;
    else settingRows.push(row);
    return row;
  };
  const revoke = (slug: string, grantId: string | null, at: string) => {
    const i = grantRows.findIndex((g) => g.id === grantId && g.slug === slug);
    if (i >= 0 && grantRows[i]!.revokedAt === null) grantRows[i] = { ...grantRows[i]!, revokedAt: at };
  };
  const logAction = (slug: string, grantId: string, action: OwnerAlertActionName, target: string, via: string, at: string): OwnerAlertActionRow => {
    if (!grantId) throw new DbError("constraint", "growthSms.logAction", {}, "action_log.consent_grant_id is NOT NULL");
    const row: OwnerAlertActionRow = { id: randomUUID(), slug, consentGrantId: grantId, class: OWNER_ALERTS_CLASS, action, target, payload: { via }, performedAt: at };
    log.push(row);
    return row;
  };

  return {
    settingRows,
    grantRows,
    log,
    alertRows,
    async settings(slug) {
      return settingRows.find((s) => s.slug === slug) ?? null;
    },
    async settingsByMobile(mobile) {
      return settingRows.filter((s) => s.mobile === mobile);
    },
    async optIn(slug, input) {
      const { by, ip, at } = checkOptIn("growthSms.optIn", input);
      const prior = settingRows.find((s) => s.slug === slug);
      if (prior?.enabled && prior.consentGrantId) {
        revoke(slug, prior.consentGrantId, at);
        logAction(slug, prior.consentGrantId, OPT_OUT_ACTION, prior.mobile, "replaced", at);
      }
      const grant: OwnerAlertGrant = { id: randomUUID(), slug, class: OWNER_ALERTS_CLASS, grantedBy: by, grantedAt: at, method: input.method, evidence: input.evidence, revokedAt: null };
      grantRows.push(grant);
      const action = logAction(slug, grant.id, OPT_IN_ACTION, input.mobile, input.method, at);
      const setting = putSetting({
        slug,
        mobile: input.mobile,
        enabled: true,
        consentGrantId: grant.id,
        consentVersion: input.version,
        consentIp: ip,
        consentedAt: at,
        stoppedAt: null,
        stopVia: null,
      });
      return { setting, grant, action };
    },
    async optOut(slug, input) {
      const { at } = checkOptOut("growthSms.optOut", input);
      const cur = settingRows.find((s) => s.slug === slug);
      if (!cur || !cur.enabled || cur.consentGrantId === null) return null;
      revoke(slug, cur.consentGrantId, at);
      const action = logAction(slug, cur.consentGrantId, OPT_OUT_ACTION, cur.mobile, input.via, at);
      const setting = putSetting({ ...cur, enabled: false, consentGrantId: null, stoppedAt: at, stopVia: input.via });
      return { setting, action };
    },
    async grants(slug) {
      return grantRows.filter((g) => g.slug === slug);
    },
    async actions(slug) {
      return log.filter((r) => r.slug === slug);
    },
    async claimAlert(slug, input) {
      const { ref, caller, at } = checkClaim("growthSms.claimAlert", input);
      const existing = alertRows.find((r) => r.slug === slug && r.trigger === input.trigger && r.triggerRef === ref);
      if (existing) return { row: existing, duplicate: true };
      const row: OwnerAlertLogRow = {
        id: randomUUID(),
        slug,
        trigger: input.trigger,
        triggerRef: ref,
        caller,
        status: "pending",
        skipReason: null,
        consentGrantId: null,
        providerMessageSid: null,
        localDay: input.localDay,
        createdAt: at,
      };
      alertRows.push(row);
      return { row, duplicate: false };
    },
    async finishAlert(slug, id, outcome) {
      const op = "growthSms.finishAlert";
      const i = alertRows.findIndex((r) => r.id === id && r.slug === slug);
      if (i < 0) throw new DbError("not_found", op, {}, "No alert with that id for that tenant.");
      const cur = alertRows[i]!;
      if (cur.status !== "pending") throw new DbError("conflict", op, {}, "That alert is already settled.");
      checkFinish(op, outcome);
      let next: OwnerAlertLogRow;
      if (outcome.status === "sent") {
        next = { ...cur, status: "sent", consentGrantId: outcome.consentGrantId, providerMessageSid: outcome.providerMessageSid };
      } else if (outcome.status === "skipped") {
        next = { ...cur, status: "skipped", skipReason: outcome.skipReason };
      } else {
        next = { ...cur, status: "failed", consentGrantId: outcome.consentGrantId };
      }
      alertRows[i] = next;
      return next;
    },
    async alerts(slug) {
      return alertRows.filter((r) => r.slug === slug);
    },
  };
}
