import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers, PgResult } from "./photos-postgres";
import {
  ACCOUNT_SID_SHAPE,
  checkAlert,
  checkConsent,
  checkCreateAccount,
  checkLedger,
  checkMessage,
  checkRegistration,
  checkStep,
  checkTemplate,
  CONSENT_EVENTS,
  CONSENT_SOURCES,
  E164_SHAPE,
  instant,
  LEDGER_KINDS,
  REJECTION_FAULTS,
  SMS_ACCOUNT_EVENTS_TABLE,
  SMS_ACCOUNT_STEPS,
  SMS_ACCOUNTS_TABLE,
  SMS_CONSENT_TABLE,
  SMS_DIRECTIONS,
  SMS_KINDS,
  SMS_MESSAGES_TABLE,
  SMS_READ_MAX,
  SMS_REGISTRATION_STATUSES,
  USAGE_ALERT_KINDS,
  USAGE_ALERTS_TABLE,
  USAGE_LEDGER_TABLE,
  USAGE_RESOURCES,
  type ConsentEventRow,
  type SmsAccountEventRow,
  type SmsAccountRow,
  type SmsMessageRow,
  type SmsStore,
  type UsageAlertRow,
  type UsageLedgerRow,
} from "./sms";
import { SMS_PICTURE_COUNTING_LIVE } from "@/app/_lib/sms/flag";

/**
 * The missed-call text-back store over 0050's tables (issue #12, ADR-0050),
 * built from the shared adapter's helpers (`pgHelpersOf`), as the owner alert
 * store (#68) is. 0050 is NOT APPLIED: until it is, every request here fails
 * on a missing table, and no entry point reaches this store while
 * SMS_TEXT_BACK_LIVE is false.
 *
 * Service role only: 0050 revokes the client grants. Every read and write is
 * filtered on the tenant resolved from the caller's slug, except
 * `accountBySubaccount` (an inbound webhook arrives with only the provider's
 * account SID), which answers the row with its own tenant's slug, and
 * `spikeAlertsSince` (/ops lists every tenant's recent spikes), which joins
 * each row to its own tenant's slug.
 *
 * Consent is append only: this store inserts consent events and never updates
 * or deletes one (0050's grant and trigger refuse both anyway).
 *
 * A message's provider SID is unique across all tenants. A repeated SID for
 * the same tenant answers the first row (a retried webhook); a SID already
 * held by another tenant is a conflict, never that tenant's row.
 *
 * Input is checked by the same functions the memory store uses, before any
 * request. Queries are built with the client's filters; no SQL is assembled
 * from strings.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
/** PostgREST answers `+00:00`; the memory store and its callers use `toISOString()`. */
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
/** A `date` column comes back as `YYYY-MM-DD`. */
const DateKey = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
/** `numeric` may come back as a number or a string. */
const Numeric = z.coerce.number().finite();
const PAGE = 1000;

const ACCOUNT_COLS =
  "subaccount_sid, registration_status, rejection_reason, rejection_fault, text_back_template, template_approved_at, created_at, updated_at, closed_at";
const RawAccount = z.object({
  subaccount_sid: z.string().nullable(),
  registration_status: z.enum(SMS_REGISTRATION_STATUSES),
  rejection_reason: z.string().nullable(),
  rejection_fault: z.enum(REJECTION_FAULTS).nullable(),
  text_back_template: z.string().nullable(),
  template_approved_at: Timestamp.nullable(),
  created_at: Timestamp,
  updated_at: Timestamp,
  closed_at: Timestamp.nullable(),
});
const RawAccountWithSlug = RawAccount.extend({ tenants: z.object({ slug: z.string() }) });

function toAccount(raw: z.infer<typeof RawAccount>, slug: string): SmsAccountRow {
  return {
    slug,
    subaccountSid: raw.subaccount_sid,
    registrationStatus: raw.registration_status,
    rejectionReason: raw.rejection_reason,
    rejectionFault: raw.rejection_fault,
    textBackTemplate: raw.text_back_template,
    templateApprovedAt: isoOrNull(raw.template_approved_at),
    createdAt: iso(raw.created_at),
    updatedAt: iso(raw.updated_at),
    closedAt: isoOrNull(raw.closed_at),
  };
}

const STEP_COLS = "id, step, target, at";
const RawStep = z.object({ id: z.string(), step: z.enum(SMS_ACCOUNT_STEPS), target: z.string(), at: Timestamp });
const toStep = (r: z.infer<typeof RawStep>, slug: string): SmsAccountEventRow => ({ id: r.id, slug, step: r.step, target: r.target, at: iso(r.at) });

const CONSENT_COLS = "id, phone, event, source, evidence, prompt_version, at";
const RawConsent = z.object({ id: z.string(), phone: z.string(), event: z.enum(CONSENT_EVENTS), source: z.enum(CONSENT_SOURCES), evidence: z.string(), prompt_version: z.string().nullable(), at: Timestamp });
const toConsent = (r: z.infer<typeof RawConsent>, slug: string): ConsentEventRow => ({
  id: r.id,
  slug,
  phone: r.phone,
  event: r.event,
  source: r.source,
  evidence: r.evidence,
  promptVersion: r.prompt_version,
  at: iso(r.at),
});

const MESSAGE_COLS = "id, direction, kind, counterpart, business_number, body, segments, provider_sid, at";
const RawMessage = z.object({
  id: z.string(),
  direction: z.enum(SMS_DIRECTIONS),
  kind: z.enum(SMS_KINDS),
  counterpart: z.string(),
  business_number: z.string(),
  body: z.string(),
  segments: z.number().int(),
  media_count: z.number().int().optional(),
  provider_sid: z.string().nullable(),
  at: Timestamp,
});
const RawMessageWithTenant = RawMessage.extend({ tenant_id: z.string() });
const toMessage = (r: z.infer<typeof RawMessage>, slug: string): SmsMessageRow => ({
  id: r.id,
  slug,
  direction: r.direction,
  kind: r.kind,
  counterpart: r.counterpart,
  businessNumber: r.business_number,
  body: r.body,
  segments: r.segments,
  ...(r.media_count === undefined ? {} : { mediaCount: r.media_count }),
  providerSid: r.provider_sid,
  at: iso(r.at),
});

const ALERT_COLS = "id, resource, kind, key, count, baseline, at";
const RawAlert = z.object({ id: z.string(), resource: z.enum(USAGE_RESOURCES), kind: z.enum(USAGE_ALERT_KINDS), key: DateKey, count: z.number().int(), baseline: Numeric, at: Timestamp });
const RawAlertWithSlug = RawAlert.extend({ tenants: z.object({ slug: z.string() }) });
const toAlert = (r: z.infer<typeof RawAlert>, slug: string): UsageAlertRow => ({
  id: r.id,
  slug,
  resource: r.resource,
  kind: r.kind,
  key: r.key,
  count: r.count,
  baseline: r.baseline,
  at: iso(r.at),
});

const LEDGER_COLS = "id, kind, period_key, line_item, units, unit_cents, amount_cents, billable, at";
const RawLedger = z.object({
  id: z.string(),
  kind: z.enum(LEDGER_KINDS),
  period_key: DateKey,
  line_item: z.string(),
  units: z.number().int(),
  unit_cents: z.number().int(),
  amount_cents: z.number().int(),
  billable: z.boolean(),
  at: Timestamp,
});
const toLedger = (r: z.infer<typeof RawLedger>, slug: string): UsageLedgerRow => ({
  id: r.id,
  slug,
  kind: r.kind,
  periodKey: r.period_key,
  lineItem: r.line_item,
  units: r.units,
  unitCents: r.unit_cents,
  amountCents: r.amount_cents,
  billable: r.billable,
  at: iso(r.at),
});

export function postgresSmsStore(h: PgHelpers, options: { readonly countPictures?: boolean } = {}): SmsStore {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;
  // 0079 is not applied: the column is named only while the switch is on.
  const countPictures = options.countPictures ?? SMS_PICTURE_COUNTING_LIVE;
  const messageCols = countPictures ? `${MESSAGE_COLS}, media_count` : MESSAGE_COLS;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async function readAccount(op: string, tenantId: string): Promise<z.infer<typeof RawAccount> | null> {
    return one(op, RawAccount, client.from(SMS_ACCOUNTS_TABLE).select(ACCOUNT_COLS).eq("tenant_id", tenantId).maybeSingle());
  }

  /** One update of the tenant's own account row; no row is `not_found`, as the memory store. */
  async function patchAccount(op: string, slug: string, patch: Record<string, unknown>): Promise<SmsAccountRow> {
    const tenantId = await tenantIdOrNull(op, slug);
    if (tenantId === null) throw new DbError("not_found", op, {}, "No texting account for that tenant.");
    const updated = await rows(op, RawAccount, client.from(SMS_ACCOUNTS_TABLE).update(patch).eq("tenant_id", tenantId).select(ACCOUNT_COLS));
    if (!updated[0]) throw new DbError("not_found", op, {}, "No texting account for that tenant.");
    return toAccount(updated[0], slug);
  }

  /** Inserts once on a unique key: the inserted row, or null when the key already exists. */
  async function insertOnce<T>(op: string, schema: z.ZodType<T>, table: string, row: Record<string, unknown>, onConflict: string, cols: string): Promise<T | null> {
    const inserted = await rows(op, schema, client.from(table).upsert(row, { onConflict, ignoreDuplicates: true }).select(cols));
    return inserted[0] ?? null;
  }

  async function mustInsert<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<PgResult>): Promise<T> {
    const raw = await one(op, schema, query);
    if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
    return raw;
  }

  return {
    account: (slug) =>
      run("sms.account", async () => {
        const op = "sms.account";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await readAccount(op, tenantId);
        return raw ? toAccount(raw, slug) : null;
      }),

    accountBySubaccount: (sid) =>
      run("sms.accountBySubaccount", async () => {
        const op = "sms.accountBySubaccount";
        // Not an account SID is never a row (and never reaches Postgres as a filter).
        if (typeof sid !== "string" || !ACCOUNT_SID_SHAPE.test(sid)) return null;
        const raw = await one(
          op,
          RawAccountWithSlug,
          client.from(SMS_ACCOUNTS_TABLE).select(`${ACCOUNT_COLS}, tenants!inner(slug)`).eq("subaccount_sid", sid).is("closed_at", null).maybeSingle(),
        );
        return raw ? toAccount(raw, raw.tenants.slug) : null;
      }),

    openAccountSlugs: () =>
      run("sms.openAccountSlugs", async () => {
        const op = "sms.openAccountSlugs";
        const raws = await pageAll(op, RawAccountWithSlug, (from, to) =>
          client.from(SMS_ACCOUNTS_TABLE).select(`${ACCOUNT_COLS}, tenants!inner(slug)`).is("closed_at", null).order("tenant_id", { ascending: true }).range(from, to),
        );
        return raws.map((r) => r.tenants.slug).sort();
      }),

    createAccount: (slug, input) =>
      run("sms.createAccount", async () => {
        const op = "sms.createAccount";
        const { subaccountSid, at } = checkCreateAccount(op, input);
        const tenantId = await tenantIdFor(op, slug);
        // 0050's unique tenant_id and subaccount_sid answer a second account as 23505, a conflict.
        const raw = await mustInsert(
          op,
          RawAccount,
          client
            .from(SMS_ACCOUNTS_TABLE)
            .insert({ tenant_id: tenantId, subaccount_sid: subaccountSid, registration_status: "subaccount_created", created_at: at, updated_at: at })
            .select(ACCOUNT_COLS)
            .single(),
        );
        return toAccount(raw, slug);
      }),

    setRegistration: (slug, input) =>
      run("sms.setRegistration", async () => {
        const { status, reason, fault, at } = checkRegistration("sms.setRegistration", input);
        return patchAccount("sms.setRegistration", slug, { registration_status: status, rejection_reason: reason, rejection_fault: fault, updated_at: at });
      }),

    setTextBackTemplate: (slug, input) =>
      run("sms.setTextBackTemplate", async () => {
        const { template, at } = checkTemplate("sms.setTextBackTemplate", input);
        return patchAccount("sms.setTextBackTemplate", slug, { text_back_template: template, template_approved_at: template === null ? null : at, updated_at: at });
      }),

    closeAccount: (slug, when) =>
      run("sms.closeAccount", async () => {
        const op = "sms.closeAccount";
        const at = instant(op, when);
        const tenantId = await tenantIdOrNull(op, slug);
        const cur = tenantId === null ? null : await readAccount(op, tenantId);
        if (!cur) throw new DbError("not_found", op, {}, "No texting account for that tenant.");
        // The first close time stays; a second close only moves updated_at.
        return patchAccount(op, slug, { registration_status: "closed", closed_at: cur.closed_at ?? at, updated_at: at });
      }),

    logStep: (slug, input) =>
      run("sms.logStep", async () => {
        const op = "sms.logStep";
        const s = checkStep(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const raw = await mustInsert(op, RawStep, client.from(SMS_ACCOUNT_EVENTS_TABLE).insert({ tenant_id: tenantId, ...s }).select(STEP_COLS).single());
        return toStep(raw, slug);
      }),

    steps: (slug) =>
      run("sms.steps", async () => {
        const op = "sms.steps";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawStep, (from, to) =>
          client.from(SMS_ACCOUNT_EVENTS_TABLE).select(STEP_COLS).eq("tenant_id", tenantId).order("at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map((r) => toStep(r, slug));
      }),

    appendConsent: (slug, input) =>
      run("sms.appendConsent", async () => {
        const op = "sms.appendConsent";
        const c = checkConsent(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const raw = await mustInsert(op, RawConsent, client.from(SMS_CONSENT_TABLE).insert({ tenant_id: tenantId, phone: c.phone, event: c.event, source: c.source, evidence: c.evidence, prompt_version: c.promptVersion, at: c.at }).select(CONSENT_COLS).single());
        return toConsent(raw, slug);
      }),

    latestConsent: (slug, phone) =>
      run("sms.latestConsent", async () => {
        const op = "sms.latestConsent";
        // Not a US number never has an event (and never reaches Postgres as a filter).
        if (typeof phone !== "string" || !E164_SHAPE.test(phone)) return null;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        // Latest by event time; a tie goes to the later insert, as the memory store's `>=`.
        const newest = (pending: boolean) => {
          const q = client.from(SMS_CONSENT_TABLE).select(CONSENT_COLS).eq("tenant_id", tenantId).eq("phone", phone);
          return rows(op, RawConsent, (pending ? q.eq("event", "opt_in_pending") : q.neq("event", "opt_in_pending")).order("at", { ascending: false }).order("created_at", { ascending: false }).limit(1));
        };
        // An opt in or out always outranks a pending form tick.
        const decided = await newest(false);
        const found = decided.length > 0 ? decided : await newest(true);
        return found[0] ? toConsent(found[0], slug) : null;
      }),

    consentEvents: (slug) =>
      run("sms.consentEvents", async () => {
        const op = "sms.consentEvents";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawConsent, (from, to) =>
          client
            .from(SMS_CONSENT_TABLE)
            .select(CONSENT_COLS)
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map((r) => toConsent(r, slug));
      }),

    recordMessage: (slug, input) =>
      run("sms.recordMessage", async () => {
        const op = "sms.recordMessage";
        const m = checkMessage(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const row = {
          tenant_id: tenantId,
          direction: m.direction,
          kind: m.kind,
          counterpart: m.counterpart,
          business_number: m.businessNumber,
          body: m.body,
          segments: m.segments,
          ...(countPictures ? { media_count: m.mediaCount } : {}),
          provider_sid: m.providerSid,
          at: m.at,
        };
        if (m.providerSid === null) {
          return toMessage(await mustInsert(op, RawMessage, client.from(SMS_MESSAGES_TABLE).insert(row).select(messageCols).single()), slug);
        }
        // ON CONFLICT (provider_sid) DO NOTHING: only an inserted row comes back.
        const inserted = await insertOnce(op, RawMessage, SMS_MESSAGES_TABLE, row, "provider_sid", messageCols);
        if (inserted) return toMessage(inserted, slug);
        const existing = await one(op, RawMessageWithTenant, client.from(SMS_MESSAGES_TABLE).select(`tenant_id, ${messageCols}`).eq("provider_sid", m.providerSid).maybeSingle());
        if (!existing) throw new DbError("malformed_response", op, {}, "The insert neither inserted nor found a row.");
        if (existing.tenant_id !== tenantId) throw new DbError("conflict", op, {}, "That message SID is recorded for another tenant.");
        return toMessage(existing, slug);
      }),

    messages: (slug) =>
      run("sms.messages", async () => {
        const op = "sms.messages";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        // Newest first, at most SMS_READ_MAX, read in pages the server's row cap allows.
        const out: SmsMessageRow[] = [];
        for (let from = 0; from < SMS_READ_MAX; from += PAGE) {
          const to = Math.min(from + PAGE, SMS_READ_MAX) - 1;
          const page = await rows(
            op,
            RawMessage,
            client
              .from(SMS_MESSAGES_TABLE)
              .select(messageCols)
              .eq("tenant_id", tenantId)
              .order("at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          );
          for (const r of page) out.push(toMessage(r, slug));
          if (page.length < to - from + 1) break;
        }
        return out;
      }),

    recordAlert: (slug, input) =>
      run("sms.recordAlert", async () => {
        const op = "sms.recordAlert";
        const a = checkAlert(op, input);
        const tenantId = await tenantIdFor(op, slug);
        // ON CONFLICT (tenant_id, resource, kind, key) DO NOTHING: a repeat is null, as the memory store.
        const inserted = await insertOnce(op, RawAlert, USAGE_ALERTS_TABLE, { tenant_id: tenantId, ...a }, "tenant_id,resource,kind,key", ALERT_COLS);
        return inserted ? toAlert(inserted, slug) : null;
      }),

    alerts: (slug) =>
      run("sms.alerts", async () => {
        const op = "sms.alerts";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawAlert, (from, to) =>
          client.from(USAGE_ALERTS_TABLE).select(ALERT_COLS).eq("tenant_id", tenantId).order("at", { ascending: false }).order("id", { ascending: false }).range(from, to),
        );
        return raws.map((r) => toAlert(r, slug));
      }),

    spikeAlertsSince: (since, limit) =>
      run("sms.spikeAlertsSince", async () => {
        const op = "sms.spikeAlertsSince";
        const n = Math.max(0, Math.floor(limit));
        if (n === 0 || Number.isNaN(since.getTime())) return [];
        const raws = await rows(
          op,
          RawAlertWithSlug,
          client
            .from(USAGE_ALERTS_TABLE)
            .select(`${ALERT_COLS}, tenants!inner(slug)`)
            .eq("kind", "spike")
            .gte("at", since.toISOString())
            .order("at", { ascending: false })
            .order("id", { ascending: false })
            .limit(n),
        );
        return raws.map((r) => toAlert(r, r.tenants.slug));
      }),

    recordLedger: (slug, input) =>
      run("sms.recordLedger", async () => {
        const op = "sms.recordLedger";
        const l = checkLedger(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const row = {
          tenant_id: tenantId,
          kind: l.kind,
          period_key: l.periodKey,
          line_item: l.lineItem,
          discriminator: l.discriminator,
          units: l.units,
          unit_cents: l.unitCents,
          amount_cents: l.amountCents,
          billable: l.billable,
          at: l.at,
        };
        // ON CONFLICT on usage_ledger_once DO NOTHING; a repeat answers the first line, as the memory store.
        const inserted = await insertOnce(op, RawLedger, USAGE_LEDGER_TABLE, row, "tenant_id,period_key,kind,line_item,discriminator", LEDGER_COLS);
        if (inserted) return toLedger(inserted, slug);
        const existing = await one(
          op,
          RawLedger,
          client
            .from(USAGE_LEDGER_TABLE)
            .select(LEDGER_COLS)
            .eq("tenant_id", tenantId)
            .eq("period_key", l.periodKey)
            .eq("kind", l.kind)
            .eq("line_item", l.lineItem)
            .eq("discriminator", l.discriminator)
            .maybeSingle(),
        );
        if (!existing) throw new DbError("malformed_response", op, {}, "The insert neither inserted nor found a row.");
        return toLedger(existing, slug);
      }),

    ledger: (slug) =>
      run("sms.ledger", async () => {
        const op = "sms.ledger";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, RawLedger, (from, to) =>
          client.from(USAGE_LEDGER_TABLE).select(LEDGER_COLS).eq("tenant_id", tenantId).order("at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map((r) => toLedger(r, slug));
      }),
  };
}
