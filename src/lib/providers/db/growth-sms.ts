import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import { CALL_SID_SHAPE, E164_SHAPE } from "./call-tracking";

/**
 * Issue #68, ADR-0050: owner text alerts for new requests and the missed-call
 * instant reply. Table names, lists and shapes are kept in step with
 * 0050_growth_sms_alerts.sql (growth-sms-migration.test.ts).
 *
 * Its own interface, as the call tracking store (0049). Only the in-memory
 * implementation exists; the postgres adapter lands once Brendan approves and
 * applies 0050. Until then the postgres backend's wiring refuses every call,
 * and the whole feature is behind GROWTH_SMS_ALERTS_LIVE, which is false.
 *
 * Consent, three kinds:
 *
 *   owner alerts   the owner's consent to get texts from CustomerReady. A
 *                  `consent_grants` row of class `sms_owner_alerts` with the
 *                  exact words, and an `action_log` row naming it, for every
 *                  opt in, opt out, STOP and START. The number, the version
 *                  hash of the words, the time and the IP sit on the
 *                  owner's settings row beside the grant.
 *   reply on       the owner's consent to the missed-call reply, sent in the
 *                  business's name: a grant of class `sms_instant_reply`
 *                  and its action_log row, on and off from /account.
 *   instant reply  the caller's keypress on the missed-call prompt. One row
 *                  per call: caller, time, prompt version and the key. Not a
 *                  `consent_grants` row: that table records the owner's
 *                  consent to us, and the caller consents to the business.
 *
 * Tenant isolation: every read and write is keyed by the tenant's slug but
 * `settingsByMobile` (an owner's STOP arrives with only a phone number) and
 * the keypress write (a webhook arrives with only a call SID, and the row it
 * names carries its own slug).
 */

export const OWNER_ALERT_SETTINGS_TABLE = "owner_alert_settings";
export const OWNER_ALERT_LOG_TABLE = "owner_alert_log";
export const MISSED_CALL_KEYPRESSES_TABLE = "missed_call_keypresses";
export const MISSED_CALL_REPLIES_TABLE = "missed_call_replies";
export const INSTANT_REPLY_SETTINGS_TABLE = "instant_reply_settings";

/** The owner's consent to alert texts. Not a Google action class (the `call_recording` precedent). */
export const OWNER_ALERTS_CLASS = "sms_owner_alerts" as const;
/** A START text from the owner's phone: the one grant method beside `portal_toggle` this class takes. */
export const SMS_KEYWORD_METHOD = "sms_keyword" as const;
export const OWNER_ALERT_GRANT_METHODS = ["portal_toggle", SMS_KEYWORD_METHOD] as const;
export type OwnerAlertGrantMethod = (typeof OWNER_ALERT_GRANT_METHODS)[number];

/**
 * The owner's consent to the missed-call reply: a text sent in the business's
 * own name, so an act on the owner's behalf (INV-1) with its own class, apart
 * from alerts to the owner. The `site_photos` and `call_recording` precedent.
 */
export const INSTANT_REPLY_CLASS = "sms_instant_reply" as const;
export type GrowthSmsClass = typeof OWNER_ALERTS_CLASS | typeof INSTANT_REPLY_CLASS;

export const OPT_IN_ACTION = "owner_alerts.opt_in";
export const OPT_OUT_ACTION = "owner_alerts.opt_out";
export const REPLY_ON_ACTION = "instant_reply.on";
export const REPLY_OFF_ACTION = "instant_reply.off";
export type OwnerAlertActionName = typeof OPT_IN_ACTION | typeof OPT_OUT_ACTION | typeof REPLY_ON_ACTION | typeof REPLY_OFF_ACTION;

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

export const REPLY_SKIP_REASONS = ["no_owner_grant", "no_keypress", "no_caller", "campaign_not_approved", "suppressed", "landline", "lookup_failed"] as const;
export type ReplySkipReason = (typeof REPLY_SKIP_REASONS)[number];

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

/** The owner's choice to have missed callers offered one text in the business's name. */
export interface InstantReplySetting {
  readonly slug: string;
  readonly enabled: boolean;
  /** The live `sms_instant_reply` grant while on; null while off. */
  readonly consentGrantId: string | null;
  readonly consentVersion: string;
  readonly consentIp: string | null;
  readonly consentedAt: string;
  readonly stoppedAt: string | null;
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

export interface KeypressRow {
  readonly id: string;
  readonly slug: string;
  readonly trackingNumberId: string;
  readonly providerCallSid: string;
  readonly caller: string | null;
  /** The key pressed, as Twilio reported it. Only "1" is consent. */
  readonly digits: string;
  readonly consented: boolean;
  /** SHA-256 of the prompt the caller heard (hex). */
  readonly promptVersion: string;
  readonly pressedAt: string;
}

export interface ReplyRow {
  readonly id: string;
  readonly slug: string;
  readonly keypressId: string;
  /** The owner's `sms_instant_reply` grant the send relied on. Required on every sent row. */
  readonly consentGrantId: string | null;
  readonly status: SendStatus;
  readonly skipReason: ReplySkipReason | null;
  readonly providerMessageSid: string | null;
  /** Counts toward the plan's included texts. True for every sent reply; owner alerts never count. */
  readonly billable: boolean;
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

export interface NewKeypress {
  readonly slug: string;
  readonly trackingNumberId: string;
  readonly providerCallSid: string;
  readonly caller: string | null;
  readonly digits: string;
  readonly promptVersion: string;
  readonly at: Date;
}

export interface NewReply {
  readonly consentGrantId: string | null;
  readonly status: SendStatus;
  readonly skipReason: ReplySkipReason | null;
  readonly providerMessageSid: string | null;
  readonly at: Date;
}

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
  instantReply(slug: string): Promise<InstantReplySetting | null>;
  /** Turns the reply on with a new `sms_instant_reply` grant and its action_log row. Conflict when already on. */
  enableInstantReply(slug: string, input: { by: string; evidence: string; version: string; ip: string | null; at: Date }): Promise<{ setting: InstantReplySetting; grant: OwnerAlertGrant; action: OwnerAlertActionRow }>;
  /** Revokes the live grant and logs that. Null when already off. */
  disableInstantReply(slug: string, input: { by: string; at: Date }): Promise<{ setting: InstantReplySetting; action: OwnerAlertActionRow } | null>;
  grants(slug: string): Promise<OwnerAlertGrant[]>;
  actions(slug: string): Promise<OwnerAlertActionRow[]>;
  /** Claims the one row for a tenant, trigger and ref, `pending`. A second claim answers `duplicate` with the first row. */
  claimAlert(slug: string, input: AlertClaim): Promise<{ row: OwnerAlertLogRow; duplicate: boolean }>;
  /** Settles a pending row once. A settled row is never changed again. */
  finishAlert(slug: string, id: string, outcome: AlertFinish): Promise<OwnerAlertLogRow>;
  alerts(slug: string): Promise<OwnerAlertLogRow[]>;
  /** One row per call. A second keypress on the same call returns the first. */
  recordKeypress(input: NewKeypress): Promise<{ row: KeypressRow; duplicate: boolean }>;
  keypresses(slug: string): Promise<KeypressRow[]>;
  /** One reply row per keypress. A second answers `duplicate` with the first. */
  recordReply(slug: string, keypressId: string, input: NewReply): Promise<{ row: ReplyRow; duplicate: boolean }>;
  replies(slug: string): Promise<ReplyRow[]>;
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

/** In memory, for tests and files mode. A local server forgets it on restart. */
export function memoryGrowthSms(): GrowthSmsStore & {
  readonly settingRows: OwnerAlertSetting[];
  readonly grantRows: OwnerAlertGrant[];
  readonly log: OwnerAlertActionRow[];
  readonly alertRows: OwnerAlertLogRow[];
  readonly keypressRows: KeypressRow[];
  readonly replyRows: ReplyRow[];
  readonly instantReplyRows: InstantReplySetting[];
} {
  const instantReplyRows: InstantReplySetting[] = [];
  const settingRows: OwnerAlertSetting[] = [];
  const grantRows: OwnerAlertGrant[] = [];
  const log: OwnerAlertActionRow[] = [];
  const alertRows: OwnerAlertLogRow[] = [];
  const keypressRows: KeypressRow[] = [];
  const replyRows: ReplyRow[] = [];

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
    const klass: GrowthSmsClass = action === REPLY_ON_ACTION || action === REPLY_OFF_ACTION ? INSTANT_REPLY_CLASS : OWNER_ALERTS_CLASS;
    const row: OwnerAlertActionRow = { id: randomUUID(), slug, consentGrantId: grantId, class: klass, action, target, payload: { via }, performedAt: at };
    log.push(row);
    return row;
  };

  return {
    settingRows,
    grantRows,
    log,
    alertRows,
    keypressRows,
    replyRows,
    instantReplyRows,
    async instantReply(slug) {
      return instantReplyRows.find((r) => r.slug === slug) ?? null;
    },
    async enableInstantReply(slug, input) {
      const op = "growthSms.enableInstantReply";
      if (!VERSION_SHAPE.test(input.version)) throw bad(op, "version is not a SHA-256 hex digest.");
      if (typeof input.evidence !== "string" || input.evidence.trim().length < 1 || input.evidence.length > CONSENT_EVIDENCE_MAX) throw bad(op, "evidence is required.");
      const by = oneLine(op, input.by, "by", ACTOR_MAX);
      const ip = input.ip === null ? null : oneLine(op, input.ip, "ip", IP_MAX);
      const at = instant(op, input.at);
      const i = instantReplyRows.findIndex((r) => r.slug === slug);
      if (i >= 0 && instantReplyRows[i]!.enabled) throw new DbError("conflict", op, {}, "The instant reply is already on.");
      const grant: OwnerAlertGrant = { id: randomUUID(), slug, class: INSTANT_REPLY_CLASS, grantedBy: by, grantedAt: at, method: "portal_toggle", evidence: input.evidence, revokedAt: null };
      grantRows.push(grant);
      const action = logAction(slug, grant.id, REPLY_ON_ACTION, slug, "portal_toggle", at);
      const setting: InstantReplySetting = { slug, enabled: true, consentGrantId: grant.id, consentVersion: input.version, consentIp: ip, consentedAt: at, stoppedAt: null };
      if (i >= 0) instantReplyRows[i] = setting;
      else instantReplyRows.push(setting);
      return { setting, grant, action };
    },
    async disableInstantReply(slug, input) {
      const op = "growthSms.disableInstantReply";
      oneLine(op, input.by, "by", ACTOR_MAX);
      const at = instant(op, input.at);
      const i = instantReplyRows.findIndex((r) => r.slug === slug);
      const cur = i >= 0 ? instantReplyRows[i]! : null;
      if (!cur || !cur.enabled || cur.consentGrantId === null) return null;
      revoke(slug, cur.consentGrantId, at);
      const action = logAction(slug, cur.consentGrantId, REPLY_OFF_ACTION, slug, "portal_toggle", at);
      const setting: InstantReplySetting = { ...cur, enabled: false, consentGrantId: null, stoppedAt: at };
      instantReplyRows[i] = setting;
      return { setting, action };
    },
    async settings(slug) {
      return settingRows.find((s) => s.slug === slug) ?? null;
    },
    async settingsByMobile(mobile) {
      return settingRows.filter((s) => s.mobile === mobile);
    },
    async optIn(slug, input) {
      const op = "growthSms.optIn";
      if (!E164_SHAPE.test(input.mobile)) throw bad(op, "mobile is not a US number.");
      if (!(OWNER_ALERT_GRANT_METHODS as readonly string[]).includes(input.method)) throw bad(op, "method is not allowed for this class.");
      if (!VERSION_SHAPE.test(input.version)) throw bad(op, "version is not a SHA-256 hex digest.");
      if (typeof input.evidence !== "string" || input.evidence.trim().length < 1 || input.evidence.length > CONSENT_EVIDENCE_MAX) throw bad(op, "evidence is required.");
      const by = oneLine(op, input.by, "by", ACTOR_MAX);
      const ip = input.ip === null ? null : oneLine(op, input.ip, "ip", IP_MAX);
      const at = instant(op, input.at);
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
      const op = "growthSms.optOut";
      if (!(STOP_VIAS as readonly string[]).includes(input.via)) throw bad(op, "via is not a stop route.");
      oneLine(op, input.by, "by", ACTOR_MAX);
      const at = instant(op, input.at);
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
      const op = "growthSms.claimAlert";
      if (!(ALERT_TRIGGERS as readonly string[]).includes(input.trigger)) throw bad(op, "trigger is not a trigger.");
      const ref = oneLine(op, input.triggerRef, "triggerRef", TRIGGER_REF_MAX);
      if (!LOCAL_DAY_SHAPE.test(input.localDay)) throw bad(op, "localDay is not a date.");
      const caller = e164OrNull(op, input.caller);
      const at = instant(op, input.at);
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
      let next: OwnerAlertLogRow;
      if (outcome.status === "sent") {
        if (!outcome.consentGrantId || !MESSAGE_SID_SHAPE.test(outcome.providerMessageSid)) {
          throw new DbError("constraint", op, {}, "a sent alert names its grant and message SID");
        }
        next = { ...cur, status: "sent", consentGrantId: outcome.consentGrantId, providerMessageSid: outcome.providerMessageSid };
      } else if (outcome.status === "skipped") {
        if (!(ALERT_SKIP_REASONS as readonly string[]).includes(outcome.skipReason)) throw bad(op, "a skipped alert names its reason.");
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
    async recordKeypress(input) {
      const op = "growthSms.recordKeypress";
      if (!CALL_SID_SHAPE.test(input.providerCallSid)) throw bad(op, "providerCallSid is not a call SID.");
      if (!VERSION_SHAPE.test(input.promptVersion)) throw bad(op, "promptVersion is not a SHA-256 hex digest.");
      if (typeof input.digits !== "string" || !/^[0-9*#]{1,4}$/.test(input.digits)) throw bad(op, "digits is not a keypress.");
      const at = instant(op, input.at);
      const existing = keypressRows.find((k) => k.providerCallSid === input.providerCallSid);
      if (existing) return { row: existing, duplicate: true };
      const row: KeypressRow = {
        id: randomUUID(),
        slug: input.slug,
        trackingNumberId: input.trackingNumberId,
        providerCallSid: input.providerCallSid,
        caller: e164OrNull(op, input.caller),
        digits: input.digits,
        consented: input.digits === "1",
        promptVersion: input.promptVersion,
        pressedAt: at,
      };
      keypressRows.push(row);
      return { row, duplicate: false };
    },
    async keypresses(slug) {
      return keypressRows.filter((k) => k.slug === slug);
    },
    async recordReply(slug, keypressId, input) {
      const op = "growthSms.recordReply";
      const press = keypressRows.find((k) => k.id === keypressId && k.slug === slug);
      if (!press) throw new DbError("not_found", op, {}, "No keypress with that id for that tenant.");
      if (!(SEND_STATUSES as readonly string[]).includes(input.status)) throw bad(op, "status is not a status.");
      if (input.status === "sent" && (!press.consented || !input.consentGrantId || input.providerMessageSid === null || !MESSAGE_SID_SHAPE.test(input.providerMessageSid))) {
        throw new DbError("constraint", op, {}, "a sent reply needs a consenting keypress, the owner's grant and a message SID");
      }
      if (input.status === "skipped" && (input.skipReason === null || !(REPLY_SKIP_REASONS as readonly string[]).includes(input.skipReason))) {
        throw bad(op, "a skipped reply names its reason.");
      }
      const at = instant(op, input.at);
      const existing = replyRows.find((r) => r.keypressId === keypressId);
      if (existing) return { row: existing, duplicate: true };
      const row: ReplyRow = {
        id: randomUUID(),
        slug,
        keypressId,
        consentGrantId: input.consentGrantId,
        status: input.status,
        skipReason: input.status === "skipped" ? input.skipReason : null,
        providerMessageSid: input.providerMessageSid,
        billable: input.status === "sent",
        createdAt: at,
      };
      replyRows.push(row);
      return { row, duplicate: false };
    },
    async replies(slug) {
      return replyRows.filter((r) => r.slug === slug);
    },
  };
}
