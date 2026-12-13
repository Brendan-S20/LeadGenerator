import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { isValidInstant } from "./rules";

/**
 * Issue #11, ADR-0049: Command call tracking. The table names, the status
 * and source lists and the field shapes are kept in step with
 * 0049_call_tracking.sql (call-tracking-migration.test.ts).
 *
 * Its own interface, not a member of `Db`, as the directory store. Only the
 * in-memory implementation exists: the postgres adapter lands once Brendan
 * approves and applies 0049, the GBP store's precedent (issue #64). Until
 * then the postgres backend's wiring refuses every call (fail closed), and
 * the whole feature is behind CALL_TRACKING_LIVE, which is false.
 *
 * Tenant isolation: every read and write but `numberByE164` and the call
 * event writes is keyed by the tenant's slug. Those three key on a Twilio
 * identifier (the dialed number, the call SID) because a webhook arrives with
 * no tenant; the row they find carries its own slug and nothing else is read.
 */

export const TRACKING_NUMBERS_TABLE = "tracking_numbers";
export const CALL_LOG_TABLE = "call_log";

/** Where a number is shown. One number per source (ADR-0049). */
export const CALL_SOURCES = ["site", "gbp"] as const;
export type CallSource = (typeof CALL_SOURCES)[number];

/** What the owner's phone shows on a forwarded call. */
export const CALLER_ID_MODES = ["caller", "tracking"] as const;
export type CallerIdMode = (typeof CALLER_ID_MODES)[number];

/** `in_progress` until the dial reports how it ended. */
export const CALL_STATUSES = ["in_progress", "answered", "missed", "voicemail"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** Not an action class Google defines: the owner's consent to record calls (the `site_photos` precedent). */
export const CALL_RECORDING_CLASS = "call_recording" as const;
export const RECORDING_ON_ACTION = "call_tracking.recording_on";
export const RECORDING_OFF_ACTION = "call_tracking.recording_off";

export const E164_SHAPE = /^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/;
export const NUMBER_SID_SHAPE = /^PN[0-9a-f]{32}$/;
export const ACCOUNT_SID_SHAPE = /^AC[0-9a-f]{32}$/;
export const CALL_SID_SHAPE = /^CA[0-9a-f]{32}$/;
/** Rows one read returns, newest first. A bound, not a page size. */
export const CALL_READ_MAX = 5000;
export const CONSENT_EVIDENCE_MAX = 2000;
export const ACTOR_MAX = 128;

export interface TrackingNumberRow {
  readonly id: string;
  readonly slug: string;
  readonly source: CallSource;
  readonly e164: string;
  readonly providerSid: string;
  /** The Twilio account the number lives in (a #12 subaccount, or the main account). */
  readonly providerAccount: string;
  /** The owner's phone, E.164. Calls forward here. */
  readonly forwardTo: string;
  readonly callerIdMode: CallerIdMode;
  readonly recordingEnabled: boolean;
  /** The live `call_recording` grant while recording is on; null while off. */
  readonly recordingGrantId: string | null;
  readonly provisionedAt: string;
  /** Set by #12's teardown. Nothing in this feature sets it. */
  readonly releasedAt: string | null;
}

export interface CallRow {
  readonly id: string;
  readonly slug: string;
  readonly trackingNumberId: string;
  readonly providerCallSid: string;
  readonly source: CallSource;
  /** The caller's number in E.164, or null when withheld or not a US number. */
  readonly caller: string | null;
  readonly startedAt: string;
  /** Seconds the owner's leg was connected; null until the dial ends. */
  readonly durationSeconds: number | null;
  /** Twilio's DialCallStatus, as reported. */
  readonly dialStatus: string | null;
  /** Twilio's AnsweredBy for the owner's leg, as reported. */
  readonly answeredBy: string | null;
  readonly status: CallStatus;
  readonly recorded: boolean;
}

export interface RecordingGrant {
  readonly id: string;
  readonly slug: string;
  readonly class: typeof CALL_RECORDING_CLASS;
  readonly grantedBy: string;
  readonly grantedAt: string;
  readonly method: "portal_toggle";
  /** The exact words the owner agreed to. */
  readonly evidence: string;
  readonly revokedAt: string | null;
}

export interface CallActionRow {
  readonly id: string;
  readonly slug: string;
  readonly consentGrantId: string;
  readonly class: typeof CALL_RECORDING_CLASS;
  readonly action: typeof RECORDING_ON_ACTION | typeof RECORDING_OFF_ACTION;
  readonly target: string;
  readonly payload: unknown;
  readonly performedAt: string;
}

export interface NewTrackingNumber {
  readonly source: CallSource;
  readonly e164: string;
  readonly providerSid: string;
  readonly providerAccount: string;
  readonly forwardTo: string;
  readonly at: Date;
}

export interface CallStart {
  readonly providerCallSid: string;
  readonly caller: string | null;
  readonly at: Date;
}

export interface CallEvent {
  readonly dialStatus?: string;
  readonly durationSeconds?: number;
  readonly answeredBy?: string;
  readonly recorded?: boolean;
}

export interface CallTrackingStore {
  /** The tenant's live number for a source, or null. */
  activeNumber(slug: string, source: CallSource): Promise<TrackingNumberRow | null>;
  /** Every live number of the tenant. */
  activeNumbers(slug: string): Promise<TrackingNumberRow[]>;
  /** Every number the tenant has held, released ones too: what a closed billing period is counted from (#12). */
  allNumbers(slug: string): Promise<TrackingNumberRow[]>;
  /** The live number a call was placed to, whichever tenant holds it. Webhooks only. */
  numberByE164(e164: string): Promise<TrackingNumberRow | null>;
  /** One live number per tenant and source, and one live row per number: a second is a conflict. */
  saveNumber(slug: string, input: NewTrackingNumber): Promise<TrackingNumberRow>;
  setCallerIdMode(slug: string, numberId: string, mode: CallerIdMode): Promise<TrackingNumberRow>;
  /**
   * Turns recording on with a new grant and its action_log row, or off by
   * revoking the live grant and logging that against it. Both in one call so
   * no number records without a live grant and no grant change goes unlogged.
   */
  enableRecording(slug: string, numberId: string, input: { by: string; evidence: string; at: Date }): Promise<{ number: TrackingNumberRow; grant: RecordingGrant; action: CallActionRow }>;
  disableRecording(slug: string, numberId: string, input: { by: string; at: Date }): Promise<{ number: TrackingNumberRow; action: CallActionRow }>;
  recordingGrants(slug: string): Promise<RecordingGrant[]>;
  actions(slug: string): Promise<CallActionRow[]>;
  /** Logs a call as it arrives. The same call SID twice returns the first row. */
  recordCallStart(number: TrackingNumberRow, input: CallStart): Promise<CallRow>;
  /** Applies a dial or machine-detection callback; the status is worked out again from the merged row. Null when no such call. */
  applyCallEvent(providerCallSid: string, event: CallEvent): Promise<CallRow | null>;
  /** The tenant's calls, newest first, at most CALL_READ_MAX. */
  calls(slug: string): Promise<CallRow[]>;
  /**
   * Issue #12's teardown: marks a live number released after Twilio released
   * it. The row and its calls are kept. Releasing twice returns the row.
   */
  releaseNumber(slug: string, numberId: string, at: Date): Promise<TrackingNumberRow>;
}

/**
 * The status of a call from what Twilio reported. Until the dial ends it is
 * in progress. A connected owner leg is a voicemail when Twilio's machine
 * detection says a machine picked up, and answered otherwise (a person, or
 * detection that could not tell). Any other end is missed.
 */
export function classifyCall(dialStatus: string | null, answeredBy: string | null): CallStatus {
  if (dialStatus === null) return "in_progress";
  if (dialStatus === "completed" || dialStatus === "answered") {
    return answeredBy !== null && (answeredBy.startsWith("machine") || answeredBy === "fax") ? "voicemail" : "answered";
  }
  return "missed";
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

export function validNewNumber(op: string, input: NewTrackingNumber): NewTrackingNumber & { atIso: string } {
  if (!(CALL_SOURCES as readonly string[]).includes(input.source)) throw bad(op, "source is not a source.");
  if (!E164_SHAPE.test(input.e164)) throw bad(op, "e164 is not a US number.");
  if (!E164_SHAPE.test(input.forwardTo)) throw bad(op, "forwardTo is not a US number.");
  if (input.forwardTo === input.e164) throw bad(op, "a number cannot forward to itself.");
  if (!NUMBER_SID_SHAPE.test(input.providerSid)) throw bad(op, "providerSid is not a number SID.");
  if (!ACCOUNT_SID_SHAPE.test(input.providerAccount)) throw bad(op, "providerAccount is not an account SID.");
  return { ...input, atIso: instant(op, input.at) };
}

/** A caller's number as stored: E.164 or null (withheld, anonymous, international). */
export function callerOrNull(raw: string | null | undefined): string | null {
  return typeof raw === "string" && E164_SHAPE.test(raw) ? raw : null;
}

/** In memory, for tests and files mode. A local server forgets it on restart. */
export function memoryCallTracking(): CallTrackingStore & {
  readonly numbers: TrackingNumberRow[];
  readonly callRows: CallRow[];
  readonly grants: RecordingGrant[];
  readonly log: CallActionRow[];
} {
  const numbers: TrackingNumberRow[] = [];
  const callRows: CallRow[] = [];
  const grants: RecordingGrant[] = [];
  const log: CallActionRow[] = [];

  const put = (row: TrackingNumberRow) => {
    const i = numbers.findIndex((n) => n.id === row.id);
    numbers[i] = row;
    return row;
  };
  const owned = (op: string, slug: string, id: string) => {
    const row = numbers.find((n) => n.id === id && n.slug === slug && n.releasedAt === null);
    if (!row) throw new DbError("not_found", op, {}, "No live number with that id for that tenant.");
    return row;
  };
  const logAction = (slug: string, grantId: string, action: CallActionRow["action"], target: string, at: string): CallActionRow => {
    if (!grantId) throw new DbError("constraint", "callTracking.logAction", {}, "action_log.consent_grant_id is NOT NULL");
    const row: CallActionRow = { id: randomUUID(), slug, consentGrantId: grantId, class: CALL_RECORDING_CLASS, action, target, payload: null, performedAt: at };
    log.push(row);
    return row;
  };

  return {
    numbers,
    callRows,
    grants,
    log,
    async activeNumber(slug, source) {
      return numbers.find((n) => n.slug === slug && n.source === source && n.releasedAt === null) ?? null;
    },
    async activeNumbers(slug) {
      return numbers.filter((n) => n.slug === slug && n.releasedAt === null);
    },
    async allNumbers(slug) {
      return numbers.filter((n) => n.slug === slug);
    },
    async numberByE164(e164) {
      return numbers.find((n) => n.e164 === e164 && n.releasedAt === null) ?? null;
    },
    async saveNumber(slug, raw) {
      const op = "callTracking.saveNumber";
      const input = validNewNumber(op, raw);
      if (numbers.some((n) => n.releasedAt === null && ((n.slug === slug && n.source === input.source) || n.e164 === input.e164))) {
        throw new DbError("conflict", op, {}, "A live number already exists for that tenant and source, or that number is in use.");
      }
      const row: TrackingNumberRow = {
        id: randomUUID(),
        slug,
        source: input.source,
        e164: input.e164,
        providerSid: input.providerSid,
        providerAccount: input.providerAccount,
        forwardTo: input.forwardTo,
        callerIdMode: "caller",
        recordingEnabled: false,
        recordingGrantId: null,
        provisionedAt: input.atIso,
        releasedAt: null,
      };
      numbers.push(row);
      return row;
    },
    async setCallerIdMode(slug, id, mode) {
      const op = "callTracking.setCallerIdMode";
      if (!(CALLER_ID_MODES as readonly string[]).includes(mode)) throw bad(op, "mode is not a caller ID mode.");
      return put({ ...owned(op, slug, id), callerIdMode: mode });
    },
    async enableRecording(slug, id, input) {
      const op = "callTracking.enableRecording";
      const current = owned(op, slug, id);
      const at = instant(op, input.at);
      const by = oneLine(op, input.by, "by", ACTOR_MAX);
      if (typeof input.evidence !== "string" || input.evidence.trim().length < 1 || input.evidence.length > CONSENT_EVIDENCE_MAX) throw bad(op, "evidence is required.");
      if (current.recordingEnabled) throw new DbError("conflict", op, {}, "Recording is already on.");
      const grant: RecordingGrant = { id: randomUUID(), slug, class: CALL_RECORDING_CLASS, grantedBy: by, grantedAt: at, method: "portal_toggle", evidence: input.evidence, revokedAt: null };
      grants.push(grant);
      const action = logAction(slug, grant.id, RECORDING_ON_ACTION, current.e164, at);
      const number = put({ ...current, recordingEnabled: true, recordingGrantId: grant.id });
      return { number, grant, action };
    },
    async disableRecording(slug, id, input) {
      const op = "callTracking.disableRecording";
      const current = owned(op, slug, id);
      const at = instant(op, input.at);
      oneLine(op, input.by, "by", ACTOR_MAX);
      if (!current.recordingEnabled || current.recordingGrantId === null) throw new DbError("conflict", op, {}, "Recording is already off.");
      const gi = grants.findIndex((g) => g.id === current.recordingGrantId && g.slug === slug);
      if (gi >= 0 && grants[gi]!.revokedAt === null) grants[gi] = { ...grants[gi]!, revokedAt: at };
      const action = logAction(slug, current.recordingGrantId, RECORDING_OFF_ACTION, current.e164, at);
      const number = put({ ...current, recordingEnabled: false, recordingGrantId: null });
      return { number, action };
    },
    async recordingGrants(slug) {
      return grants.filter((g) => g.slug === slug);
    },
    async actions(slug) {
      return log.filter((r) => r.slug === slug);
    },
    async recordCallStart(number, input) {
      const op = "callTracking.recordCallStart";
      if (!CALL_SID_SHAPE.test(input.providerCallSid)) throw bad(op, "providerCallSid is not a call SID.");
      const at = instant(op, input.at);
      const existing = callRows.find((c) => c.providerCallSid === input.providerCallSid);
      if (existing) return existing;
      const row: CallRow = {
        id: randomUUID(),
        slug: number.slug,
        trackingNumberId: number.id,
        providerCallSid: input.providerCallSid,
        source: number.source,
        caller: callerOrNull(input.caller),
        startedAt: at,
        durationSeconds: null,
        dialStatus: null,
        answeredBy: null,
        status: "in_progress",
        recorded: false,
      };
      callRows.push(row);
      return row;
    },
    async applyCallEvent(sid, event) {
      const i = callRows.findIndex((c) => c.providerCallSid === sid);
      if (i < 0) return null;
      const cur = callRows[i]!;
      const duration = event.durationSeconds;
      const merged = {
        ...cur,
        dialStatus: event.dialStatus ?? cur.dialStatus,
        answeredBy: event.answeredBy ?? cur.answeredBy,
        durationSeconds: duration !== undefined && Number.isInteger(duration) && duration >= 0 ? duration : cur.durationSeconds,
        recorded: cur.recorded || event.recorded === true,
      };
      const next: CallRow = { ...merged, status: classifyCall(merged.dialStatus, merged.answeredBy) };
      callRows[i] = next;
      return next;
    },
    async releaseNumber(slug, id, when) {
      const op = "callTracking.releaseNumber";
      const at = instant(op, when);
      const row = numbers.find((n) => n.id === id && n.slug === slug);
      if (!row) throw new DbError("not_found", op, {}, "No number with that id for that tenant.");
      if (row.releasedAt !== null) return row;
      return put({ ...row, releasedAt: at < row.provisionedAt ? row.provisionedAt : at });
    },
    async calls(slug) {
      return callRows
        .filter((c) => c.slug === slug)
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
        .slice(0, CALL_READ_MAX);
    },
  };
}
