import { z } from "zod";
import { DbError } from "./errors";
import {
  checkClaim,
  checkFinish,
  checkOptIn,
  checkOptOut,
  OPT_IN_ACTION,
  OPT_OUT_ACTION,
  OWNER_ALERT_GRANT_METHODS,
  OWNER_ALERT_LOG_TABLE,
  OWNER_ALERT_SETTINGS_TABLE,
  OWNER_ALERTS_CLASS,
  ALERT_SKIP_REASONS,
  ALERT_STATUSES,
  ALERT_TRIGGERS,
  STOP_VIAS,
  type GrowthSmsStore,
  type OwnerAlertActionName,
  type OwnerAlertActionRow,
  type OwnerAlertGrant,
  type OwnerAlertLogRow,
  type OwnerAlertSetting,
} from "./growth-sms";
import type { PgHelpers } from "./photos-postgres";

/**
 * The owner text alert store over 0052's tables (issue #68, ADR-0052), built
 * from the shared adapter's helpers (`pgHelpersOf`), as the review reply and
 * Business Profile stores are. 0052 is NOT APPLIED: until it is, every
 * request here fails on a missing table or a refused `sms_owner_alerts`
 * class, and no entry point reaches this store while GROWTH_SMS_ALERTS_LIVE
 * is false.
 *
 * Service role only: 0052 revokes the client grants. Every read and write is
 * keyed by the tenant resolved from the caller's slug, except
 * `settingsByMobile` (a STOP or START arrives with only the owner's number),
 * which answers each row with its own tenant's slug.
 *
 * Opt in and opt out are several requests, not one transaction (no RPC: that
 * would need a new migration). They run in an order that fails closed: the
 * settings row is turned off before any grant is revoked, and turned on only
 * after its new grant and that grant's action_log row exist. A failure part
 * way leaves alerts off, never on against a revoked or unlogged grant; a new
 * grant whose log or settings write fails is revoked before the error leaves.
 *
 * `claimAlert` is one insert on 0052's unique (tenant, trigger, ref), so two
 * callbacks for one call get one row. `finishAlert` is one update filtered on
 * `status = 'pending'`, so a settled row is never changed again.
 */

export const CONSENT_GRANTS_TABLE = "consent_grants";
export const ACTION_LOG_TABLE = "action_log";

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
/** PostgREST answers `+00:00`; the memory store and its callers use `toISOString()`. */
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

const SETTING_COLS = "mobile, enabled, consent_grant_id, consent_version, consent_ip, consented_at, stopped_at, stop_via";
const RawSetting = z.object({
  mobile: z.string(),
  enabled: z.boolean(),
  consent_grant_id: z.string().nullable(),
  consent_version: z.string(),
  consent_ip: z.string().nullable(),
  consented_at: Timestamp,
  stopped_at: Timestamp.nullable(),
  stop_via: z.enum(STOP_VIAS).nullable(),
});
const RawSettingWithSlug = RawSetting.extend({ tenants: z.object({ slug: z.string() }) });

function toSetting(raw: z.infer<typeof RawSetting>, slug: string): OwnerAlertSetting {
  return {
    slug,
    mobile: raw.mobile,
    enabled: raw.enabled,
    consentGrantId: raw.consent_grant_id,
    consentVersion: raw.consent_version,
    consentIp: raw.consent_ip,
    consentedAt: iso(raw.consented_at),
    stoppedAt: isoOrNull(raw.stopped_at),
    stopVia: raw.stop_via,
  };
}

const GRANT_COLS = "id, granted_by, granted_at, method, evidence, revoked_at";
const RawGrant = z.object({
  id: z.string(),
  granted_by: z.string(),
  granted_at: Timestamp,
  method: z.enum(OWNER_ALERT_GRANT_METHODS),
  evidence: z.string(),
  revoked_at: Timestamp.nullable(),
});

function toGrant(raw: z.infer<typeof RawGrant>, slug: string): OwnerAlertGrant {
  return {
    id: raw.id,
    slug,
    class: OWNER_ALERTS_CLASS,
    grantedBy: raw.granted_by,
    grantedAt: iso(raw.granted_at),
    method: raw.method,
    evidence: raw.evidence,
    revokedAt: isoOrNull(raw.revoked_at),
  };
}

const ACTION_COLS = "id, consent_grant_id, action, target, payload, performed_at";
const RawAction = z.object({
  id: z.string(),
  consent_grant_id: z.string(),
  action: z.enum([OPT_IN_ACTION, OPT_OUT_ACTION]),
  target: z.string().nullable(),
  payload: z.object({ via: z.string() }),
  performed_at: Timestamp,
});

function toAction(raw: z.infer<typeof RawAction>, slug: string): OwnerAlertActionRow {
  return {
    id: raw.id,
    slug,
    consentGrantId: raw.consent_grant_id,
    class: OWNER_ALERTS_CLASS,
    action: raw.action,
    target: raw.target ?? "",
    payload: { via: raw.payload.via },
    performedAt: iso(raw.performed_at),
  };
}

const ALERT_COLS = "id, trigger, trigger_ref, caller, status, skip_reason, consent_grant_id, provider_message_sid, local_day, created_at";
const RawAlert = z.object({
  id: z.string(),
  trigger: z.enum(ALERT_TRIGGERS),
  trigger_ref: z.string(),
  caller: z.string().nullable(),
  status: z.enum(ALERT_STATUSES),
  skip_reason: z.enum(ALERT_SKIP_REASONS).nullable(),
  consent_grant_id: z.string().nullable(),
  provider_message_sid: z.string().nullable(),
  local_day: z.string(),
  created_at: Timestamp,
});

function toAlert(raw: z.infer<typeof RawAlert>, slug: string): OwnerAlertLogRow {
  return {
    id: raw.id,
    slug,
    trigger: raw.trigger,
    triggerRef: raw.trigger_ref,
    caller: raw.caller,
    status: raw.status,
    skipReason: raw.skip_reason,
    consentGrantId: raw.consent_grant_id,
    providerMessageSid: raw.provider_message_sid,
    localDay: raw.local_day,
    createdAt: iso(raw.created_at),
  };
}

export function postgresGrowthSmsStore(h: PgHelpers): GrowthSmsStore {
  const { client, run, exec, rows, one, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async function readSetting(op: string, tenantId: string, slug: string): Promise<OwnerAlertSetting | null> {
    const raw = await one(op, RawSetting, client.from(OWNER_ALERT_SETTINGS_TABLE).select(SETTING_COLS).eq("tenant_id", tenantId).maybeSingle());
    return raw ? toSetting(raw, slug) : null;
  }

  /** Turns the row off, only if it still names `grantId` (the 0052 check: off names no grant). */
  async function turnOff(op: string, tenantId: string, grantId: string, at: string, stop: { stoppedAt: string | null; stopVia: string | null }): Promise<boolean> {
    const updated = await rows(
      op,
      z.object({ tenant_id: z.string() }),
      client
        .from(OWNER_ALERT_SETTINGS_TABLE)
        .update({ enabled: false, consent_grant_id: null, stopped_at: stop.stoppedAt, stop_via: stop.stopVia, updated_at: at })
        .eq("tenant_id", tenantId)
        .eq("enabled", true)
        .eq("consent_grant_id", grantId)
        .select("tenant_id"),
    );
    return updated.length > 0;
  }

  /** Revokes one live grant of this class for this tenant. The 0001 trigger refuses a second revoke, so only a live row is touched. */
  async function revoke(op: string, tenantId: string, grantId: string, at: string): Promise<void> {
    await exec(
      op,
      client.from(CONSENT_GRANTS_TABLE).update({ revoked_at: at }).eq("tenant_id", tenantId).eq("id", grantId).eq("class", OWNER_ALERTS_CLASS).is("revoked_at", null),
    );
  }

  async function logAction(op: string, tenantId: string, slug: string, grantId: string, action: OwnerAlertActionName, target: string, via: string, at: string): Promise<OwnerAlertActionRow> {
    const raw = await one(
      op,
      RawAction,
      client
        .from(ACTION_LOG_TABLE)
        .insert({ tenant_id: tenantId, consent_grant_id: grantId, class: OWNER_ALERTS_CLASS, action, target, payload: { via }, performed_at: at })
        .select(ACTION_COLS)
        .single(),
    );
    if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
    return toAction(raw, slug);
  }

  return {
    settings: (slug) =>
      run("growthSms.settings", async () => {
        const op = "growthSms.settings";
        const tenantId = await tenantIdOrNull(op, slug);
        return tenantId === null ? null : readSetting(op, tenantId, slug);
      }),

    settingsByMobile: (mobile) =>
      run("growthSms.settingsByMobile", async () => {
        const op = "growthSms.settingsByMobile";
        const raws = await rows(
          op,
          RawSettingWithSlug,
          client.from(OWNER_ALERT_SETTINGS_TABLE).select(`${SETTING_COLS}, tenants!inner(slug)`).eq("mobile", mobile).order("tenant_id", { ascending: true }),
        );
        return raws.map((r) => toSetting(r, r.tenants.slug));
      }),

    optIn: (slug, input) =>
      run("growthSms.optIn", async () => {
        const op = "growthSms.optIn";
        const { by, ip, at } = checkOptIn(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const prior = await readSetting(op, tenantId, slug);
        if (prior?.enabled && prior.consentGrantId) {
          // Off first, then revoke and log: a failure here leaves alerts off.
          if (await turnOff(op, tenantId, prior.consentGrantId, at, { stoppedAt: prior.stoppedAt, stopVia: prior.stopVia })) {
            await revoke(op, tenantId, prior.consentGrantId, at);
            await logAction(op, tenantId, slug, prior.consentGrantId, OPT_OUT_ACTION, prior.mobile, "replaced", at);
          }
        }
        const rawGrant = await one(
          op,
          RawGrant,
          client
            .from(CONSENT_GRANTS_TABLE)
            .insert({ tenant_id: tenantId, class: OWNER_ALERTS_CLASS, granted_by: by, granted_at: at, method: input.method, evidence: input.evidence })
            .select(GRANT_COLS)
            .single(),
        );
        if (!rawGrant) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
        const grant = toGrant(rawGrant, slug);
        try {
          const action = await logAction(op, tenantId, slug, grant.id, OPT_IN_ACTION, input.mobile, input.method, at);
          const rawSetting = await one(
            op,
            RawSetting,
            client
              .from(OWNER_ALERT_SETTINGS_TABLE)
              .upsert(
                {
                  tenant_id: tenantId,
                  mobile: input.mobile,
                  enabled: true,
                  consent_grant_id: grant.id,
                  consent_version: input.version,
                  consent_ip: ip,
                  consented_at: at,
                  stopped_at: null,
                  stop_via: null,
                  updated_at: at,
                },
                { onConflict: "tenant_id" },
              )
              .select(SETTING_COLS)
              .single(),
          );
          if (!rawSetting) throw new DbError("malformed_response", op, {}, "The upsert returned no row.");
          return { setting: toSetting(rawSetting, slug), grant, action };
        } catch (error) {
          // The grant must not stay live without its log row or its settings row.
          await revoke(op, tenantId, grant.id, at).catch(() => undefined);
          throw error;
        }
      }),

    optOut: (slug, input) =>
      run("growthSms.optOut", async () => {
        const op = "growthSms.optOut";
        const { at } = checkOptOut(op, input);
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const cur = await readSetting(op, tenantId, slug);
        if (!cur || !cur.enabled || cur.consentGrantId === null) return null;
        // Off first: a second opt out racing this one finds nothing to turn off and answers null.
        if (!(await turnOff(op, tenantId, cur.consentGrantId, at, { stoppedAt: at, stopVia: input.via }))) return null;
        await revoke(op, tenantId, cur.consentGrantId, at);
        const action = await logAction(op, tenantId, slug, cur.consentGrantId, OPT_OUT_ACTION, cur.mobile, input.via, at);
        const setting: OwnerAlertSetting = { ...cur, enabled: false, consentGrantId: null, stoppedAt: at, stopVia: input.via };
        return { setting, action };
      }),

    grants: (slug) =>
      run("growthSms.grants", async () => {
        const op = "growthSms.grants";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawGrant, (from, to) =>
          client
            .from(CONSENT_GRANTS_TABLE)
            .select(GRANT_COLS)
            .eq("tenant_id", tenantId)
            .eq("class", OWNER_ALERTS_CLASS)
            .order("granted_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((r) => toGrant(r, slug));
      }),

    actions: (slug) =>
      run("growthSms.actions", async () => {
        const op = "growthSms.actions";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawAction, (from, to) =>
          client
            .from(ACTION_LOG_TABLE)
            .select(ACTION_COLS)
            .eq("tenant_id", tenantId)
            .eq("class", OWNER_ALERTS_CLASS)
            .order("performed_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((r) => toAction(r, slug));
      }),

    claimAlert: (slug, input) =>
      run("growthSms.claimAlert", async () => {
        const op = "growthSms.claimAlert";
        const { ref, caller, at } = checkClaim(op, input);
        const tenantId = await tenantIdFor(op, slug);
        // ON CONFLICT (tenant_id, trigger, trigger_ref) DO NOTHING: only an inserted row comes back.
        const inserted = await rows(
          op,
          RawAlert,
          client
            .from(OWNER_ALERT_LOG_TABLE)
            .upsert(
              { tenant_id: tenantId, trigger: input.trigger, trigger_ref: ref, caller, status: "pending", local_day: input.localDay, created_at: at },
              { onConflict: "tenant_id,trigger,trigger_ref", ignoreDuplicates: true },
            )
            .select(ALERT_COLS),
        );
        if (inserted[0]) return { row: toAlert(inserted[0], slug), duplicate: false };
        const existing = await one(
          op,
          RawAlert,
          client.from(OWNER_ALERT_LOG_TABLE).select(ALERT_COLS).eq("tenant_id", tenantId).eq("trigger", input.trigger).eq("trigger_ref", ref).maybeSingle(),
        );
        if (!existing) throw new DbError("malformed_response", op, {}, "The claim neither inserted nor found a row.");
        return { row: toAlert(existing, slug), duplicate: true };
      }),

    finishAlert: (slug, id, outcome) =>
      run("growthSms.finishAlert", async () => {
        const op = "growthSms.finishAlert";
        checkFinish(op, outcome);
        // Not a uuid is not a row (and never reaches Postgres as one).
        const tenantId = UUID_SHAPE.test(id) ? await tenantIdOrNull(op, slug) : null;
        if (tenantId === null) throw new DbError("not_found", op, {}, "No alert with that id for that tenant.");
        const patch =
          outcome.status === "sent"
            ? { status: "sent", consent_grant_id: outcome.consentGrantId, provider_message_sid: outcome.providerMessageSid }
            : outcome.status === "skipped"
              ? { status: "skipped", skip_reason: outcome.skipReason }
              : { status: "failed", consent_grant_id: outcome.consentGrantId };
        const updated = await rows(
          op,
          RawAlert,
          client.from(OWNER_ALERT_LOG_TABLE).update(patch).eq("tenant_id", tenantId).eq("id", id).eq("status", "pending").select(ALERT_COLS),
        );
        if (updated[0]) return toAlert(updated[0], slug);
        const found = await one(op, z.object({ id: z.string() }), client.from(OWNER_ALERT_LOG_TABLE).select("id").eq("tenant_id", tenantId).eq("id", id).maybeSingle());
        if (!found) throw new DbError("not_found", op, {}, "No alert with that id for that tenant.");
        throw new DbError("conflict", op, {}, "That alert is already settled.");
      }),

    alerts: (slug) =>
      run("growthSms.alerts", async () => {
        const op = "growthSms.alerts";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawAlert, (from, to) =>
          client
            .from(OWNER_ALERT_LOG_TABLE)
            .select(ALERT_COLS)
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((r) => toAlert(r, slug));
      }),
  };
}
