import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { growthSmsStore, setGrowthSmsStoreForTests } from "@/app/_lib/growth-sms/wiring";
import { createDbClient } from "./client";
import { fakeDb } from "./fake";
import { memoryGrowthSms, OWNER_ALERT_LOG_TABLE, OWNER_ALERT_SETTINGS_TABLE, type OptInInput } from "./growth-sms";
import { ACTION_LOG_TABLE, CONSENT_GRANTS_TABLE, postgresGrowthSmsStore } from "./growth-sms-postgres";
import { pgHelpersOf, postgresDb } from "./postgres";
import type { Db } from "./index";

/**
 * Issue #68: the postgres owner alert store against a scripted PostgREST, and
 * how `growthSmsStore` picks a store. The tables are 0052's (not applied);
 * `growth-sms.pg.test.ts` proves them on a scratch cluster. No request leaves
 * the process and nothing is texted. Numbers are 555-01xx, reserved for
 * fiction.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OLD_GRANT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ALERT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const SLUG = "alpha-plumbing";
const MOBILE = "+12025550143";
const AT = "2026-11-12T03:00:00.000Z";
const PG_AT = "2026-11-12T03:00:00+00:00";
const VERSION = "a".repeat(64);

const OPT_IN: OptInInput = { mobile: MOBILE, by: "owner:acct-1", method: "portal_toggle", evidence: "Text me new requests.", version: VERSION, ip: "203.0.113.7", at: new Date(AT) };

const rawSetting = (patch: Record<string, unknown> = {}) => ({
  mobile: MOBILE,
  enabled: true,
  consent_grant_id: OLD_GRANT_ID,
  consent_version: VERSION,
  consent_ip: "203.0.113.7",
  consented_at: PG_AT,
  stopped_at: null,
  stop_via: null,
  ...patch,
});
const rawGrant = (patch: Record<string, unknown> = {}) => ({ id: GRANT_ID, granted_by: "owner:acct-1", granted_at: PG_AT, method: "portal_toggle", evidence: OPT_IN.evidence, revoked_at: null, ...patch });
const rawAction = (patch: Record<string, unknown> = {}) => ({ id: "log-1", consent_grant_id: GRANT_ID, action: "owner_alerts.opt_in", target: MOBILE, payload: { via: "portal_toggle" }, performed_at: PG_AT, ...patch });
const rawAlert = (patch: Record<string, unknown> = {}) => ({
  id: ALERT_ID,
  trigger: "missed_call",
  trigger_ref: "CA0001",
  caller: "+13135550188",
  status: "pending",
  skip_reason: null,
  consent_grant_id: null,
  provider_message_sid: null,
  local_day: "2026-11-11",
  created_at: PG_AT,
  ...patch,
});

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tenantLookup = (req: Req): Response | null => (req.table === "tenants" ? json([{ id: TENANT_ID }]) : null);

function scripted(handler: (req: Req) => Response): { db: Db; requests: Req[] } {
  const requests: Req[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      prefer: new Headers(init?.headers).get("prefer") ?? "",
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  return { db: postgresDb({ client, logger: () => undefined }), requests };
}

function harness(handler: (req: Req) => Response) {
  const { db, requests } = scripted(handler);
  return { store: postgresGrowthSmsStore(pgHelpersOf(db)!), requests };
}

const steps = (requests: Req[]) => requests.filter((r) => r.table !== "tenants").map((r) => `${r.method} ${r.table}`);

describe("postgresGrowthSmsStore (0052)", () => {
  it("settings filters on the tenant and maps ISO times; an unknown slug reads no table", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([rawSetting({ stopped_at: "2026-11-12T04:00:00.5+00:00", stop_via: "account", enabled: false, consent_grant_id: null })]));
    expect(await h.store.settings(SLUG)).toEqual({
      slug: SLUG,
      mobile: MOBILE,
      enabled: false,
      consentGrantId: null,
      consentVersion: VERSION,
      consentIp: "203.0.113.7",
      consentedAt: AT,
      stoppedAt: "2026-11-12T04:00:00.500Z",
      stopVia: "account",
    });
    expect(h.requests[1]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    const unknown = harness(() => json([]));
    expect(await unknown.store.settings("nobody")).toBeNull();
    expect(await unknown.store.alerts("nobody")).toEqual([]);
    expect(await unknown.store.grants("nobody")).toEqual([]);
    expect(await unknown.store.actions("nobody")).toEqual([]);
    expect(await unknown.store.optOut("nobody", { by: "owner:x", via: "account", at: new Date(AT) })).toBeNull();
    expect(unknown.requests.every((r) => r.table === "tenants")).toBe(true);
  });

  it("settingsByMobile answers each row with its own tenant's slug, through the tenants join", async () => {
    const h = harness(() => json([{ ...rawSetting(), tenants: { slug: "alpha-plumbing" } }, { ...rawSetting(), tenants: { slug: "beta-roofing" } }]));
    const rows = await h.store.settingsByMobile(MOBILE);
    expect(rows.map((r) => r.slug)).toEqual(["alpha-plumbing", "beta-roofing"]);
    expect(h.requests[0]!.params.get("mobile")).toBe(`eq.${MOBILE}`);
    expect(h.requests[0]!.params.get("select")).toContain("tenants!inner(slug)");
  });

  it("a first opt in writes the grant, then its log row naming it, then turns the settings row on", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.table === OWNER_ALERT_SETTINGS_TABLE && req.method === "GET") return json([]);
      if (req.table === CONSENT_GRANTS_TABLE) return json(rawGrant(), 201);
      if (req.table === ACTION_LOG_TABLE) return json(rawAction(), 201);
      return json(rawSetting({ consent_grant_id: GRANT_ID }), 201);
    });
    const out = await h.store.optIn(SLUG, OPT_IN);
    expect(steps(h.requests)).toEqual([`GET ${OWNER_ALERT_SETTINGS_TABLE}`, `POST ${CONSENT_GRANTS_TABLE}`, `POST ${ACTION_LOG_TABLE}`, `POST ${OWNER_ALERT_SETTINGS_TABLE}`]);
    const [, , grant, log, upsert] = h.requests;
    expect(grant!.body).toEqual({ tenant_id: TENANT_ID, class: "sms_owner_alerts", granted_by: "owner:acct-1", granted_at: AT, method: "portal_toggle", evidence: OPT_IN.evidence });
    expect(log!.body).toEqual({ tenant_id: TENANT_ID, consent_grant_id: GRANT_ID, class: "sms_owner_alerts", action: "owner_alerts.opt_in", target: MOBILE, payload: { via: "portal_toggle" }, performed_at: AT });
    expect(upsert!.params.get("on_conflict")).toBe("tenant_id");
    expect(upsert!.body).toMatchObject({ tenant_id: TENANT_ID, enabled: true, consent_grant_id: GRANT_ID, stopped_at: null, stop_via: null });
    expect(out.setting).toMatchObject({ slug: SLUG, enabled: true, consentGrantId: GRANT_ID });
    expect(out.grant).toMatchObject({ id: GRANT_ID, slug: SLUG, class: "sms_owner_alerts", revokedAt: null });
    expect(out.action).toMatchObject({ consentGrantId: GRANT_ID, action: "owner_alerts.opt_in", payload: { via: "portal_toggle" } });
  });

  it("a second opt in turns the row off before it revokes and logs the old grant", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.table === OWNER_ALERT_SETTINGS_TABLE && req.method === "GET") return json([rawSetting()]);
      if (req.table === OWNER_ALERT_SETTINGS_TABLE && req.method === "PATCH") return json([{ tenant_id: TENANT_ID }]);
      if (req.table === CONSENT_GRANTS_TABLE && req.method === "PATCH") return json([]);
      if (req.table === CONSENT_GRANTS_TABLE) return json(rawGrant(), 201);
      if (req.table === ACTION_LOG_TABLE) return json((req.body as { action: string }).action === "owner_alerts.opt_out" ? rawAction({ consent_grant_id: OLD_GRANT_ID, action: "owner_alerts.opt_out", payload: { via: "replaced" } }) : rawAction(), 201);
      return json(rawSetting({ consent_grant_id: GRANT_ID }), 201);
    });
    await h.store.optIn(SLUG, OPT_IN);
    expect(steps(h.requests)).toEqual([
      `GET ${OWNER_ALERT_SETTINGS_TABLE}`,
      `PATCH ${OWNER_ALERT_SETTINGS_TABLE}`,
      `PATCH ${CONSENT_GRANTS_TABLE}`,
      `POST ${ACTION_LOG_TABLE}`,
      `POST ${CONSENT_GRANTS_TABLE}`,
      `POST ${ACTION_LOG_TABLE}`,
      `POST ${OWNER_ALERT_SETTINGS_TABLE}`,
    ]);
    const off = h.requests[2]!;
    expect(off.body).toMatchObject({ enabled: false, consent_grant_id: null });
    expect(Object.fromEntries(off.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, enabled: "eq.true", consent_grant_id: `eq.${OLD_GRANT_ID}` });
    const revoke = h.requests[3]!;
    expect(revoke.body).toEqual({ revoked_at: AT });
    expect(Object.fromEntries(revoke.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, id: `eq.${OLD_GRANT_ID}`, class: "eq.sms_owner_alerts", revoked_at: "is.null" });
    expect(h.requests[4]!.body).toMatchObject({ consent_grant_id: OLD_GRANT_ID, action: "owner_alerts.opt_out", payload: { via: "replaced" } });
  });

  it("when the log row fails, the new grant is revoked and the settings row is never turned on", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.table === OWNER_ALERT_SETTINGS_TABLE && req.method === "GET") return json([]);
      if (req.table === CONSENT_GRANTS_TABLE && req.method === "POST") return json(rawGrant(), 201);
      if (req.table === CONSENT_GRANTS_TABLE && req.method === "PATCH") return json([]);
      return json({ code: "23503", message: "violates foreign key constraint" }, 409);
    });
    await expect(h.store.optIn(SLUG, OPT_IN)).rejects.toMatchObject({ name: "DbError" });
    expect(steps(h.requests)).not.toContain(`POST ${OWNER_ALERT_SETTINGS_TABLE}`);
    const revoke = h.requests.find((r) => r.table === CONSENT_GRANTS_TABLE && r.method === "PATCH")!;
    expect(Object.fromEntries(revoke.params)).toMatchObject({ id: `eq.${GRANT_ID}`, tenant_id: `eq.${TENANT_ID}` });
  });

  it("opt in checks its input before any request", async () => {
    const h = harness(() => json([]));
    await expect(h.store.optIn(SLUG, { ...OPT_IN, mobile: "555" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.optIn(SLUG, { ...OPT_IN, version: "nope" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.optIn(SLUG, { ...OPT_IN, method: "publish_flow" as never })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(h.requests).toEqual([]);
  });

  it("opt out turns the row off (only if it still names the live grant), then revokes, then logs", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.table === OWNER_ALERT_SETTINGS_TABLE && req.method === "GET") return json([rawSetting()]);
      if (req.table === OWNER_ALERT_SETTINGS_TABLE) return json([{ tenant_id: TENANT_ID }]);
      if (req.table === CONSENT_GRANTS_TABLE) return json([]);
      return json(rawAction({ consent_grant_id: OLD_GRANT_ID, action: "owner_alerts.opt_out", payload: { via: "sms_stop" } }), 201);
    });
    const out = await h.store.optOut(SLUG, { by: "sms:stop", via: "sms_stop", at: new Date(AT) });
    expect(steps(h.requests)).toEqual([`GET ${OWNER_ALERT_SETTINGS_TABLE}`, `PATCH ${OWNER_ALERT_SETTINGS_TABLE}`, `PATCH ${CONSENT_GRANTS_TABLE}`, `POST ${ACTION_LOG_TABLE}`]);
    expect(h.requests[2]!.body).toEqual({ enabled: false, consent_grant_id: null, stopped_at: AT, stop_via: "sms_stop", updated_at: AT });
    expect(out?.setting).toMatchObject({ enabled: false, consentGrantId: null, stoppedAt: AT, stopVia: "sms_stop" });
    expect(out?.action).toMatchObject({ consentGrantId: OLD_GRANT_ID, action: "owner_alerts.opt_out" });
  });

  it("opt out answers null when already off, or when a racing opt out turned it off first, and then revokes nothing", async () => {
    const off = harness((req) => tenantLookup(req) ?? json([rawSetting({ enabled: false, consent_grant_id: null })]));
    expect(await off.store.optOut(SLUG, { by: "owner:x", via: "account", at: new Date(AT) })).toBeNull();
    expect(steps(off.requests)).toEqual([`GET ${OWNER_ALERT_SETTINGS_TABLE}`]);
    const raced = harness((req) => tenantLookup(req) ?? (req.method === "GET" ? json([rawSetting()]) : json([])));
    expect(await raced.store.optOut(SLUG, { by: "owner:x", via: "account", at: new Date(AT) })).toBeNull();
    expect(steps(raced.requests)).toEqual([`GET ${OWNER_ALERT_SETTINGS_TABLE}`, `PATCH ${OWNER_ALERT_SETTINGS_TABLE}`]);
  });

  it("grants and actions read only this tenant's sms_owner_alerts rows", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(req.table === CONSENT_GRANTS_TABLE ? [rawGrant()] : [rawAction()]));
    expect(await h.store.grants(SLUG)).toHaveLength(1);
    expect(await h.store.actions(SLUG)).toHaveLength(1);
    for (const r of h.requests.filter((r) => r.table !== "tenants")) {
      expect(r.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
      expect(r.params.get("class")).toBe("eq.sms_owner_alerts");
    }
  });

  it("claimAlert is one ON CONFLICT (tenant_id, trigger, trigger_ref) DO NOTHING insert", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([rawAlert()], 201));
    const out = await h.store.claimAlert(SLUG, { trigger: "missed_call", triggerRef: "CA0001", caller: "+13135550188", localDay: "2026-11-11", at: new Date(AT) });
    expect(out).toMatchObject({ duplicate: false, row: { id: ALERT_ID, slug: SLUG, status: "pending", createdAt: AT, localDay: "2026-11-11" } });
    const insert = h.requests[1]!;
    expect(insert.params.get("on_conflict")).toBe("tenant_id,trigger,trigger_ref");
    expect(insert.prefer).toContain("resolution=ignore-duplicates");
    expect(insert.body).toEqual({ tenant_id: TENANT_ID, trigger: "missed_call", trigger_ref: "CA0001", caller: "+13135550188", status: "pending", local_day: "2026-11-11", created_at: AT });
  });

  it("a second claim answers duplicate with the first row, read under the same tenant", async () => {
    const h = harness((req) => tenantLookup(req) ?? (req.method === "POST" ? json([], 201) : json([rawAlert({ status: "sent", consent_grant_id: GRANT_ID, provider_message_sid: `SM${"0".repeat(32)}` })])));
    const out = await h.store.claimAlert(SLUG, { trigger: "missed_call", triggerRef: "CA0001", caller: null, localDay: "2026-11-11", at: new Date(AT) });
    expect(out).toMatchObject({ duplicate: true, row: { status: "sent" } });
    expect(Object.fromEntries(h.requests[2]!.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, trigger: "eq.missed_call", trigger_ref: "eq.CA0001" });
  });

  it("finishAlert updates only a pending row of this tenant; settled is conflict, missing or not a uuid is not_found", async () => {
    const ok = harness((req) => tenantLookup(req) ?? json([rawAlert({ status: "skipped", skip_reason: "daily_cap" })]));
    expect(await ok.store.finishAlert(SLUG, ALERT_ID, { status: "skipped", skipReason: "daily_cap" })).toMatchObject({ status: "skipped", skipReason: "daily_cap" });
    expect(ok.requests[1]!.body).toEqual({ status: "skipped", skip_reason: "daily_cap" });
    expect(Object.fromEntries(ok.requests[1]!.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, id: `eq.${ALERT_ID}`, status: "eq.pending" });

    const settled = harness((req) => tenantLookup(req) ?? (req.method === "PATCH" ? json([]) : json([{ id: ALERT_ID }])));
    await expect(settled.store.finishAlert(SLUG, ALERT_ID, { status: "failed", consentGrantId: null })).rejects.toMatchObject({ kind: "conflict" });

    const missing = harness((req) => tenantLookup(req) ?? json([]));
    await expect(missing.store.finishAlert(SLUG, ALERT_ID, { status: "failed", consentGrantId: null })).rejects.toMatchObject({ kind: "not_found" });

    const odd = harness(() => json([]));
    await expect(odd.store.finishAlert(SLUG, "not-a-uuid", { status: "failed", consentGrantId: null })).rejects.toMatchObject({ kind: "not_found" });
    expect(odd.requests).toEqual([]);
  });

  it("a sent outcome without its grant and SID is refused before any request", async () => {
    const h = harness(() => json([]));
    await expect(h.store.finishAlert(SLUG, ALERT_ID, { status: "sent", consentGrantId: GRANT_ID, providerMessageSid: "nope" })).rejects.toMatchObject({ kind: "constraint" });
    expect(h.requests).toEqual([]);
  });

  it("alerts reads past one page in a stable order; an unapplied 0052 throws", async () => {
    const page = (n: number) => Array.from({ length: n }, () => rawAlert());
    let reads = 0;
    const h = harness((req) => tenantLookup(req) ?? json(++reads === 1 ? page(1000) : page(3)));
    expect(await h.store.alerts(SLUG)).toHaveLength(1003);
    const lists = h.requests.filter((r) => r.table === OWNER_ALERT_LOG_TABLE);
    expect(lists.map((r) => r.params.get("offset"))).toEqual(["0", "1000"]);
    expect(lists[0]!.params.get("order")).toBe("created_at.asc,id.asc");
    const bare = harness((req) => tenantLookup(req) ?? json({ code: "42P01", message: 'relation "owner_alert_log" does not exist' }, 404));
    await expect(bare.store.alerts(SLUG)).rejects.toMatchObject({ name: "DbError" });
  });
});

describe("growthSmsStore wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setStoreDbForTests(null);
    setGrowthSmsStoreForTests(null);
  });

  const keepsInProcess = async () => {
    await growthSmsStore().optIn(SLUG, OPT_IN);
    return (await growthSmsStore().settings(SLUG)) !== null;
  };

  it("files mode keeps one memory store and sends nothing even with the adapter installed", async () => {
    vi.stubEnv("DATA_BACKEND", "files");
    const { db, requests } = scripted(() => json([]));
    setStoreDbForTests(db);
    expect(growthSmsStore()).toBe(growthSmsStore());
    expect(await keepsInProcess()).toBe(true);
    expect(requests).toEqual([]);
  });

  it("postgres mode with a Db that is not the adapter keeps the memory store", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(fakeDb());
    expect(await keepsInProcess()).toBe(true);
  });

  it("a bad DATA_BACKEND keeps the memory store and does not throw", async () => {
    vi.stubEnv("DATA_BACKEND", "sqlite");
    expect(await keepsInProcess()).toBe(true);
  });

  it("postgres mode with the adapter reads 0052's table; choosing the store sends nothing", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    const { db, requests } = scripted((req) => tenantLookup(req) ?? json([]));
    setStoreDbForTests(db);
    const store = growthSmsStore();
    expect(requests).toEqual([]);
    await store.alerts(SLUG);
    expect(requests.map((r) => r.table)).toEqual(["tenants", OWNER_ALERT_LOG_TABLE]);
  });

  it("a test's store wins in postgres mode; reset clears it", () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(scripted(() => json([])).db);
    const mine = memoryGrowthSms();
    setGrowthSmsStoreForTests(mine);
    expect(growthSmsStore()).toBe(mine);
    setGrowthSmsStoreForTests(null);
    expect(growthSmsStore()).not.toBe(mine);
  });
});
