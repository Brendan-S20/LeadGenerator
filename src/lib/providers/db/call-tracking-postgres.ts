import { z } from "zod";
import {
  ACTOR_MAX,
  CALL_LOG_TABLE,
  CALL_READ_MAX,
  CALL_RECORDING_CLASS,
  CALL_SID_SHAPE,
  CALLER_ID_MODES,
  CONSENT_EVIDENCE_MAX,
  RECORDING_OFF_ACTION,
  RECORDING_ON_ACTION,
  TRACKING_NUMBERS_TABLE,
  callerOrNull,
  classifyCall,
  validNewNumber,
  type CallActionRow,
  type CallRow,
  type CallTrackingStore,
  type RecordingGrant,
  type TrackingNumberRow,
} from "./call-tracking";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { isValidInstant } from "./rules";

export const SET_CALL_RECORDING_RPC = "set_call_recording";
/**
 * PostgREST's answer for a function that is not there: 404 with PGRST202, or
 * 42883 (undefined_function) while its schema cache still lists a function the
 * database has since lost.
 */
const missingFunction = (error: unknown): boolean => error instanceof DbError && error.status === 404 && (error.code === "PGRST202" || error.code === "42883");
const RpcDone = z.object({ grant_id: z.string(), action_id: z.string() });

/**
 * Issue #11, ADR-0049: `CallTrackingStore` over `tracking_numbers` and
 * `call_log` (migration 0049, NOT applied in production), with the recording
 * grant in `consent_grants` and its log in `action_log`. Service role only
 * (0049 grants no client role). Every read and write is keyed by the tenant's
 * slug, resolved to its id first; only `numberByE164` and the call-event
 * writes key on a Twilio identifier, and the row they find carries its slug.
 *
 * Fails closed: while 0049 is missing every call throws the DbError for the
 * missing table (PGRST205 / 42P01), as the refusing store did.
 *
 * ONE TRANSACTION, WITH A FALLBACK. Migration 0088 adds `set_call_recording`,
 * which does the grant, the log line and the number in one transaction; the
 * toggle calls it over RPC. If the function is missing (a database without 0088) the
 * store falls back to the older ordered path, which fails safe but is not one
 * transaction:
 *   - on: grant, then its action_log row, then the number. A failure after the
 *     grant revokes it again (best effort); the number never records without
 *     a live grant (the CHECK also holds that).
 *   - off: the number first (recording stops), then the grant is revoked, then
 *     the action is logged. A failure part way leaves recording off with the
 *     grant or its log line to finish; a retry sees "already off".
 */

const NUMBER_COLS =
  "id, source, e164, provider_sid, provider_account, forward_to, caller_id_mode, recording_enabled, recording_grant_id, provisioned_at, released_at, tenants!inner(slug)";
const CALL_COLS = "id, tracking_number_id, provider_call_sid, source, caller, started_at, duration_seconds, dial_status, answered_by, status, recorded, tenants!inner(slug)";
const GRANT_COLS = "id, class, granted_by, granted_at, method, evidence, revoked_at, tenants!inner(slug)";
const ACTION_COLS = "id, consent_grant_id, class, action, target, payload, performed_at, tenants!inner(slug)";

const Ts = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const Slug = z.object({ tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).length(1)]) });
const slugOf = (t: z.infer<typeof Slug>["tenants"]) => (Array.isArray(t) ? t[0]!.slug : t.slug);

const NumberRaw = z
  .object({
    id: z.string(),
    source: z.enum(["site", "gbp"]),
    e164: z.string(),
    provider_sid: z.string(),
    provider_account: z.string(),
    forward_to: z.string(),
    caller_id_mode: z.enum(CALLER_ID_MODES),
    recording_enabled: z.boolean(),
    recording_grant_id: z.string().nullable(),
    provisioned_at: Ts,
    released_at: Ts.nullable(),
  })
  .merge(Slug);

const CallRaw = z
  .object({
    id: z.string(),
    tracking_number_id: z.string(),
    provider_call_sid: z.string(),
    source: z.enum(["site", "gbp"]),
    caller: z.string().nullable(),
    started_at: Ts,
    duration_seconds: z.number().int().nullable(),
    dial_status: z.string().nullable(),
    answered_by: z.string().nullable(),
    status: z.enum(["in_progress", "answered", "missed", "voicemail"]),
    recorded: z.boolean(),
  })
  .merge(Slug);

const GrantRaw = z
  .object({ id: z.string(), class: z.string(), granted_by: z.string(), granted_at: Ts, method: z.string(), evidence: z.string(), revoked_at: Ts.nullable() })
  .merge(Slug);

const ActionRaw = z
  .object({ id: z.string(), consent_grant_id: z.string(), class: z.string(), action: z.string(), target: z.string().nullable(), payload: z.unknown(), performed_at: Ts })
  .merge(Slug);

const toNumber = (r: z.infer<typeof NumberRaw>): TrackingNumberRow => ({
  id: r.id,
  slug: slugOf(r.tenants),
  source: r.source,
  e164: r.e164,
  providerSid: r.provider_sid,
  providerAccount: r.provider_account,
  forwardTo: r.forward_to,
  callerIdMode: r.caller_id_mode,
  recordingEnabled: r.recording_enabled,
  recordingGrantId: r.recording_grant_id,
  provisionedAt: iso(r.provisioned_at),
  releasedAt: isoOrNull(r.released_at),
});

const toCall = (r: z.infer<typeof CallRaw>): CallRow => ({
  id: r.id,
  slug: slugOf(r.tenants),
  trackingNumberId: r.tracking_number_id,
  providerCallSid: r.provider_call_sid,
  source: r.source,
  caller: r.caller,
  startedAt: iso(r.started_at),
  durationSeconds: r.duration_seconds,
  dialStatus: r.dial_status,
  answeredBy: r.answered_by,
  status: r.status,
  recorded: r.recorded,
});

const toGrant = (r: z.infer<typeof GrantRaw>): RecordingGrant => ({
  id: r.id,
  slug: slugOf(r.tenants),
  class: CALL_RECORDING_CLASS,
  grantedBy: r.granted_by,
  grantedAt: iso(r.granted_at),
  method: "portal_toggle",
  evidence: r.evidence,
  revokedAt: isoOrNull(r.revoked_at),
});

const toAction = (r: z.infer<typeof ActionRaw>): CallActionRow => ({
  id: r.id,
  slug: slugOf(r.tenants),
  consentGrantId: r.consent_grant_id,
  class: CALL_RECORDING_CLASS,
  action: r.action as CallActionRow["action"],
  target: r.target ?? "",
  payload: r.payload ?? null,
  performedAt: iso(r.performed_at),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (op: string, why: string) => new DbError("invalid_request", op, {}, why);
const notFound = (op: string) => new DbError("not_found", op, {}, "No live number with that id for that tenant.");

function instant(op: string, at: unknown): string {
  if (!(at instanceof Date) || !isValidInstant(at)) throw bad(op, "at must be a valid instant.");
  return at.toISOString();
}
function actor(op: string, by: unknown): string {
  if (typeof by !== "string") throw bad(op, "by must be text.");
  const t = by.trim();
  if (t.length < 1 || t.length > ACTOR_MAX || /[\0\r\n]/.test(t)) throw bad(op, "by is outside its allowed length.");
  return t;
}

export function postgresCallTracking(h: PgHelpers): CallTrackingStore {
  const { client, run, exec, rows, one, tenantIdFor } = h;

  const numbersOf = (slug: string) => client.from(TRACKING_NUMBERS_TABLE).select(NUMBER_COLS).eq("tenants.slug", slug);
  const readNumber = (op: string, slug: string, id: string) => (UUID.test(id) ? one(op, NumberRaw, numbersOf(slug).eq("id", id).maybeSingle()) : Promise.resolve(null));
  const readLive = async (op: string, slug: string, id: string): Promise<TrackingNumberRow> => {
    const raw = await readNumber(op, slug, id);
    if (!raw || raw.released_at !== null) throw notFound(op);
    return toNumber(raw);
  };
  const callBySid = (op: string, sid: string) => one(op, CallRaw, client.from(CALL_LOG_TABLE).select(CALL_COLS).eq("provider_call_sid", sid).maybeSingle());

  async function logAction(op: string, tenantId: string, grantId: string, action: CallActionRow["action"], target: string, at: string): Promise<CallActionRow> {
    const inserted = await rows(
      op,
      ActionRaw,
      client.from("action_log").insert({ tenant_id: tenantId, consent_grant_id: grantId, class: CALL_RECORDING_CLASS, action, target, payload: null, performed_at: at }).select(ACTION_COLS),
    );
    if (!inserted[0]) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
    return toAction(inserted[0]);
  }

  async function revokeGrant(op: string, tenantId: string, grantId: string, at: string): Promise<void> {
    await exec(op, client.from("consent_grants").update({ revoked_at: at }).eq("id", grantId).eq("tenant_id", tenantId).eq("class", CALL_RECORDING_CLASS).is("revoked_at", null));
  }

  /**
   * One transaction (0088). Returns null when the function is missing, so the
   * caller falls back to the ordered path; a refusal by the function (P0001)
   * is a conflict, the same error the ordered path gives.
   */
  async function toggleInOneTransaction(
    op: string,
    tenantId: string,
    id: string,
    on: boolean,
    by: string,
    evidence: string | null,
    at: string,
    refused: string,
  ): Promise<{ grantId: string; actionId: string } | null> {
    let data: unknown;
    try {
      ({ data } = await exec(op, client.rpc(SET_CALL_RECORDING_RPC, { p_tenant: tenantId, p_number: id, p_on: on, p_by: by, p_evidence: evidence, p_at: at })));
    } catch (error) {
      if (missingFunction(error)) return null;
      if (error instanceof DbError && error.code === "P0001") throw new DbError("conflict", op, { code: "P0001" }, refused);
      throw error;
    }
    const parsed = RpcDone.safeParse(data);
    if (!parsed.success) throw new DbError("malformed_response", op, {}, "The function's answer is not the shape 0088 returns.");
    return { grantId: parsed.data.grant_id, actionId: parsed.data.action_id };
  }

  const grantById = async (op: string, tenantId: string, id: string) => {
    const r = await rows(op, GrantRaw, client.from("consent_grants").select(GRANT_COLS).eq("id", id).eq("tenant_id", tenantId));
    if (!r[0]) throw new DbError("malformed_response", op, {}, "The grant is not there.");
    return toGrant(r[0]);
  };
  const actionById = async (op: string, tenantId: string, id: string) => {
    const r = await rows(op, ActionRaw, client.from("action_log").select(ACTION_COLS).eq("id", id).eq("tenant_id", tenantId));
    if (!r[0]) throw new DbError("malformed_response", op, {}, "The log line is not there.");
    return toAction(r[0]);
  };

  return {
    activeNumber: (slug, source) =>
      run("callTracking.activeNumber", async () => {
        const raw = await one("callTracking.activeNumber", NumberRaw, numbersOf(slug).eq("source", source).is("released_at", null).maybeSingle());
        return raw ? toNumber(raw) : null;
      }),

    activeNumbers: (slug) =>
      run("callTracking.activeNumbers", async () => {
        const r = await rows("callTracking.activeNumbers", NumberRaw, numbersOf(slug).is("released_at", null).order("provisioned_at", { ascending: true }).order("id"));
        return r.map(toNumber);
      }),

    allNumbers: (slug) =>
      run("callTracking.allNumbers", async () => {
        const r = await rows("callTracking.allNumbers", NumberRaw, numbersOf(slug).order("provisioned_at", { ascending: true }).order("id"));
        return r.map(toNumber);
      }),

    numberByE164: (e164) =>
      run("callTracking.numberByE164", async () => {
        const raw = await one(
          "callTracking.numberByE164",
          NumberRaw,
          client.from(TRACKING_NUMBERS_TABLE).select(NUMBER_COLS).eq("e164", e164).is("released_at", null).maybeSingle(),
        );
        return raw ? toNumber(raw) : null;
      }),

    saveNumber: (slug, raw) =>
      run("callTracking.saveNumber", async () => {
        const op = "callTracking.saveNumber";
        const input = validNewNumber(op, raw);
        const tenantId = await tenantIdFor(op, slug);
        // A plain insert: the two partial unique indexes make a second live row a 23505, mapped to `conflict`.
        const inserted = await rows(
          op,
          NumberRaw,
          client
            .from(TRACKING_NUMBERS_TABLE)
            .insert({
              tenant_id: tenantId,
              source: input.source,
              e164: input.e164,
              provider_sid: input.providerSid,
              provider_account: input.providerAccount,
              forward_to: input.forwardTo,
              provisioned_at: input.atIso,
            })
            .select(NUMBER_COLS),
        );
        if (!inserted[0]) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        return toNumber(inserted[0]);
      }),

    setCallerIdMode: (slug, id, mode) =>
      run("callTracking.setCallerIdMode", async () => {
        const op = "callTracking.setCallerIdMode";
        if (!(CALLER_ID_MODES as readonly string[]).includes(mode)) throw bad(op, "mode is not a caller ID mode.");
        await readLive(op, slug, id);
        const tenantId = await tenantIdFor(op, slug);
        await exec(op, client.from(TRACKING_NUMBERS_TABLE).update({ caller_id_mode: mode }).eq("id", id).eq("tenant_id", tenantId).is("released_at", null));
        return readLive(op, slug, id);
      }),

    enableRecording: (slug, id, input) =>
      run("callTracking.enableRecording", async () => {
        const op = "callTracking.enableRecording";
        const current = await readLive(op, slug, id);
        const at = instant(op, input.at);
        const by = actor(op, input.by);
        if (typeof input.evidence !== "string" || input.evidence.trim().length < 1 || input.evidence.length > CONSENT_EVIDENCE_MAX) throw bad(op, "evidence is required.");
        if (current.recordingEnabled) throw new DbError("conflict", op, {}, "Recording is already on.");
        const tenantId = await tenantIdFor(op, slug);
        const done = await toggleInOneTransaction(op, tenantId, id, true, by, input.evidence, at, "Recording is already on, or the number was released.");
        if (done) {
          return { number: await readLive(op, slug, id), grant: await grantById(op, tenantId, done.grantId), action: await actionById(op, tenantId, done.actionId) };
        }
        // No 0088 function: the ordered path.
        const granted = await rows(
          op,
          GrantRaw,
          client
            .from("consent_grants")
            .insert({ tenant_id: tenantId, class: CALL_RECORDING_CLASS, granted_by: by, granted_at: at, method: "portal_toggle", evidence: input.evidence })
            .select(GRANT_COLS),
        );
        if (!granted[0]) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        const grant = toGrant(granted[0]);
        try {
          const action = await logAction(op, tenantId, grant.id, RECORDING_ON_ACTION, current.e164, at);
          // Filtered on "still off", so a second concurrent enable matches nothing.
          const updated = await rows(
            op,
            NumberRaw,
            client
              .from(TRACKING_NUMBERS_TABLE)
              .update({ recording_enabled: true, recording_grant_id: grant.id })
              .eq("id", id)
              .eq("tenant_id", tenantId)
              .eq("recording_enabled", false)
              .is("released_at", null)
              .select(NUMBER_COLS),
          );
          if (!updated[0]) throw new DbError("conflict", op, {}, "Recording is already on, or the number was released.");
          return { number: toNumber(updated[0]), grant, action };
        } catch (error) {
          await revokeGrant(op, tenantId, grant.id, at).catch(() => {});
          throw error;
        }
      }),

    disableRecording: (slug, id, input) =>
      run("callTracking.disableRecording", async () => {
        const op = "callTracking.disableRecording";
        const current = await readLive(op, slug, id);
        const at = instant(op, input.at);
        const by = actor(op, input.by);
        if (!current.recordingEnabled || current.recordingGrantId === null) throw new DbError("conflict", op, {}, "Recording is already off.");
        const grantId = current.recordingGrantId;
        const tenantId = await tenantIdFor(op, slug);
        const done = await toggleInOneTransaction(op, tenantId, id, false, by, null, at, "Recording is already off, or the number was released.");
        if (done) return { number: await readLive(op, slug, id), action: await actionById(op, tenantId, done.actionId) };
        // No 0088 function: the ordered path.
        // Recording stops first. Filtered on the grant just read, so a concurrent change matches nothing.
        const updated = await rows(
          op,
          NumberRaw,
          client
            .from(TRACKING_NUMBERS_TABLE)
            .update({ recording_enabled: false, recording_grant_id: null })
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .eq("recording_grant_id", grantId)
            .is("released_at", null)
            .select(NUMBER_COLS),
        );
        if (!updated[0]) throw new DbError("conflict", op, {}, "Recording is already off, or the number was released.");
        await revokeGrant(op, tenantId, grantId, at);
        const action = await logAction(op, tenantId, grantId, RECORDING_OFF_ACTION, current.e164, at);
        return { number: toNumber(updated[0]), action };
      }),

    recordingGrants: (slug) =>
      run("callTracking.recordingGrants", async () => {
        const r = await rows(
          "callTracking.recordingGrants",
          GrantRaw,
          client.from("consent_grants").select(GRANT_COLS).eq("tenants.slug", slug).eq("class", CALL_RECORDING_CLASS).order("granted_at", { ascending: true }).order("id"),
        );
        return r.map(toGrant);
      }),

    actions: (slug) =>
      run("callTracking.actions", async () => {
        const r = await rows(
          "callTracking.actions",
          ActionRaw,
          client.from("action_log").select(ACTION_COLS).eq("tenants.slug", slug).eq("class", CALL_RECORDING_CLASS).order("performed_at", { ascending: true }).order("id"),
        );
        return r.map(toAction);
      }),

    recordCallStart: (number, input) =>
      run("callTracking.recordCallStart", async () => {
        const op = "callTracking.recordCallStart";
        if (!CALL_SID_SHAPE.test(input.providerCallSid)) throw bad(op, "providerCallSid is not a call SID.");
        const at = instant(op, input.at);
        const tenantId = await tenantIdFor(op, number.slug);
        // Insert, ignoring a repeated call SID (a repeated webhook), then read the winner.
        await exec(
          op,
          client.from(CALL_LOG_TABLE).upsert(
            {
              tenant_id: tenantId,
              tracking_number_id: number.id,
              provider_call_sid: input.providerCallSid,
              source: number.source,
              caller: callerOrNull(input.caller),
              started_at: at,
            },
            { onConflict: "provider_call_sid", ignoreDuplicates: true },
          ),
        );
        const row = await callBySid(op, input.providerCallSid);
        if (!row) throw new DbError("malformed_response", op, {}, "The call row is missing after the insert.");
        return toCall(row);
      }),

    applyCallEvent: (sid, event) =>
      run("callTracking.applyCallEvent", async () => {
        const op = "callTracking.applyCallEvent";
        if (!CALL_SID_SHAPE.test(sid)) return null;
        const cur = await callBySid(op, sid);
        if (!cur) return null;
        // Only the fields the event carries are written, so two callbacks
        // landing together cannot overwrite each other with stale values.
        const patch: Record<string, unknown> = {};
        if (event.dialStatus !== undefined) patch.dial_status = event.dialStatus;
        if (event.answeredBy !== undefined) patch.answered_by = event.answeredBy;
        const d = event.durationSeconds;
        if (d !== undefined && Number.isInteger(d) && d >= 0) patch.duration_seconds = d;
        if (event.recorded === true) patch.recorded = true;
        if (Object.keys(patch).length > 0) await exec(op, client.from(CALL_LOG_TABLE).update(patch).eq("provider_call_sid", sid));
        // The status is a function of the stored row; fix it up from a fresh read.
        const merged = await callBySid(op, sid);
        if (!merged) return null;
        const status = classifyCall(merged.dial_status, merged.answered_by);
        if (status !== merged.status) {
          await exec(op, client.from(CALL_LOG_TABLE).update({ status }).eq("provider_call_sid", sid));
          return toCall({ ...merged, status });
        }
        return toCall(merged);
      }),

    calls: (slug) =>
      run("callTracking.calls", async () => {
        const out: z.infer<typeof CallRaw>[] = [];
        const STEP = 500;
        for (let from = 0; out.length < CALL_READ_MAX; from += STEP) {
          const page = await rows(
            "callTracking.calls",
            CallRaw,
            client
              .from(CALL_LOG_TABLE)
              .select(CALL_COLS)
              .eq("tenants.slug", slug)
              .order("started_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, from + STEP - 1),
          );
          out.push(...page);
          if (page.length < STEP) break;
        }
        return out.slice(0, CALL_READ_MAX).map(toCall);
      }),

    releaseNumber: (slug, id, when) =>
      run("callTracking.releaseNumber", async () => {
        const op = "callTracking.releaseNumber";
        const at = instant(op, when);
        const existing = await readNumber(op, slug, id);
        if (!existing) throw new DbError("not_found", op, {}, "No number with that id for that tenant.");
        if (existing.released_at !== null) return toNumber(existing);
        const tenantId = await tenantIdFor(op, slug);
        // The CHECK needs released_at >= provisioned_at.
        const releasedAt = new Date(at) < new Date(existing.provisioned_at) ? iso(existing.provisioned_at) : at;
        await exec(op, client.from(TRACKING_NUMBERS_TABLE).update({ released_at: releasedAt }).eq("id", id).eq("tenant_id", tenantId).is("released_at", null));
        const after = await readNumber(op, slug, id);
        if (!after) throw new DbError("not_found", op, {}, "No number with that id for that tenant.");
        return toNumber(after);
      }),
  };
}
