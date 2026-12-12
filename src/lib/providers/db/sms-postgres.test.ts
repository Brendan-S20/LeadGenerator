import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { setSmsStoreForTests, smsStore } from "@/app/_lib/sms/wiring";
import { createDbClient } from "./client";
import { fakeDb } from "./fake";
import { memorySms, SMS_ACCOUNTS_TABLE, SMS_CONSENT_TABLE, SMS_MESSAGES_TABLE, USAGE_ALERTS_TABLE, USAGE_LEDGER_TABLE, type NewMessage } from "./sms";
import { postgresSmsStore } from "./sms-postgres";
import { pgHelpersOf, postgresDb } from "./postgres";
import type { Db } from "./index";

/**
 * Issue #12: the postgres texting store against a scripted PostgREST, and how
 * `smsStore` picks a store. The tables are 0050's (not applied);
 * `sms.pg.test.ts` proves them on a scratch cluster. No request leaves the
 * process and nothing is texted: there is no sender here. Numbers are
 * 555-01xx, reserved for fiction; SIDs are made up.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TENANT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SLUG = "alpha-plumbing";
const CALLER = "+13135550188";
const BUSINESS = "+12025550143";
const ACCOUNT_SID = `AC${"1".repeat(32)}`;
const MESSAGE_SID = `SM${"2".repeat(32)}`;
const AT = "2026-11-12T03:00:00.000Z";
const PG_AT = "2026-11-12T03:00:00+00:00";

const rawAccount = (patch: Record<string, unknown> = {}) => ({
  subaccount_sid: ACCOUNT_SID,
  registration_status: "subaccount_created",
  rejection_reason: null,
  rejection_fault: null,
  text_back_template: null,
  template_approved_at: null,
  created_at: PG_AT,
  updated_at: PG_AT,
  closed_at: null,
  ...patch,
});
const rawMessage = (patch: Record<string, unknown> = {}) => ({
  id: "m-1",
  direction: "outbound",
  kind: "text_back",
  counterpart: CALLER,
  business_number: BUSINESS,
  body: "Sorry we missed you.",
  segments: 1,
  provider_sid: MESSAGE_SID,
  at: PG_AT,
  ...patch,
});
const rawConsent = (patch: Record<string, unknown> = {}) => ({ id: "c-1", phone: CALLER, event: "opt_in", source: "call_keypress", evidence: "Press 1 to get a text.", prompt_version: "a".repeat(64), at: PG_AT, ...patch });
const MESSAGE: NewMessage = { direction: "outbound", kind: "text_back", counterpart: CALLER, businessNumber: BUSINESS, body: "Sorry we missed you.", segments: 1, providerSid: MESSAGE_SID, at: new Date(AT) };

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
  return { store: postgresSmsStore(pgHelpersOf(db)!), requests };
}

const data = (requests: Req[]) => requests.filter((r) => r.table !== "tenants");

describe("postgresSmsStore (0050)", () => {
  it("account filters on the tenant and maps ISO times; an unknown slug reads no table", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([rawAccount({ updated_at: "2026-11-12T04:00:00.5+00:00" })]));
    expect(await h.store.account(SLUG)).toEqual({
      slug: SLUG,
      subaccountSid: ACCOUNT_SID,
      registrationStatus: "subaccount_created",
      rejectionReason: null,
      rejectionFault: null,
      textBackTemplate: null,
      templateApprovedAt: null,
      createdAt: AT,
      updatedAt: "2026-11-12T04:00:00.500Z",
      closedAt: null,
    });
    expect(h.requests[1]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    const unknown = harness(() => json([]));
    expect(await unknown.store.account("nobody")).toBeNull();
    expect(await unknown.store.latestConsent("nobody", CALLER)).toBeNull();
    expect(await unknown.store.messages("nobody")).toEqual([]);
    expect(await unknown.store.consentEvents("nobody")).toEqual([]);
    expect(await unknown.store.steps("nobody")).toEqual([]);
    expect(await unknown.store.alerts("nobody")).toEqual([]);
    expect(await unknown.store.ledger("nobody")).toEqual([]);
    await expect(unknown.store.setTextBackTemplate("nobody", { template: "Hi", at: new Date(AT) })).rejects.toMatchObject({ kind: "not_found" });
    expect(unknown.requests.every((r) => r.table === "tenants")).toBe(true);
  });

  it("accountBySubaccount answers the open row with its own tenant's slug; a malformed SID sends nothing", async () => {
    const h = harness(() => json([{ ...rawAccount(), tenants: { slug: "beta-roofing" } }]));
    expect((await h.store.accountBySubaccount(ACCOUNT_SID))?.slug).toBe("beta-roofing");
    const q = h.requests[0]!;
    expect(q.params.get("subaccount_sid")).toBe(`eq.${ACCOUNT_SID}`);
    expect(q.params.get("closed_at")).toBe("is.null");
    expect(q.params.get("select")).toContain("tenants!inner(slug)");
    const none = harness(() => json([]));
    expect(await none.store.accountBySubaccount("AC1,tenant_id.neq.x")).toBeNull();
    expect(none.requests).toEqual([]);
  });

  it("every write carries the tenant resolved from the slug, and every update filters on it", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.table === SMS_ACCOUNTS_TABLE && req.method === "POST") return json(rawAccount(), 201);
      if (req.table === SMS_ACCOUNTS_TABLE && req.method === "PATCH") return json([rawAccount({ registration_status: "rejected", rejection_reason: "Brand name mismatch", rejection_fault: "customer" })]);
      if (req.table === SMS_CONSENT_TABLE) return json(rawConsent(), 201);
      return json([]);
    });
    await h.store.createAccount(SLUG, { subaccountSid: ACCOUNT_SID, at: new Date(AT) });
    await h.store.setRegistration(SLUG, { status: "rejected", reason: "Brand name mismatch", fault: "customer", at: new Date(AT) });
    await h.store.appendConsent(SLUG, { phone: CALLER, event: "opt_in", source: "call_keypress", evidence: "Press 1 to get a text.", promptVersion: "a".repeat(64), at: new Date(AT) });
    const [create, patch, consent] = data(h.requests);
    expect(create!.body).toEqual({ tenant_id: TENANT_ID, subaccount_sid: ACCOUNT_SID, registration_status: "subaccount_created", created_at: AT, updated_at: AT });
    expect(patch!.method).toBe("PATCH");
    expect(patch!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch!.body).toEqual({ registration_status: "rejected", rejection_reason: "Brand name mismatch", rejection_fault: "customer", updated_at: AT });
    expect(consent!.body).toEqual({ tenant_id: TENANT_ID, phone: CALLER, event: "opt_in", source: "call_keypress", evidence: "Press 1 to get a text.", prompt_version: "a".repeat(64), at: AT });
  });

  it("consent is only ever inserted: no update or delete request reaches the consent table", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(req.method === "POST" ? rawConsent() : [rawConsent()], req.method === "POST" ? 201 : 200));
    await h.store.appendConsent(SLUG, { phone: CALLER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: new Date(AT) });
    await h.store.latestConsent(SLUG, CALLER);
    await h.store.consentEvents(SLUG);
    const methods = data(h.requests).map((r) => r.method);
    expect(methods).toEqual(["POST", "GET", "GET"]);
    const latest = data(h.requests)[1]!;
    expect(Object.fromEntries(latest.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, phone: `eq.${CALLER}`, order: "at.desc,created_at.desc", limit: "1" });
  });

  it("latestConsent for a malformed phone sends nothing", async () => {
    const h = harness(() => json([]));
    expect(await h.store.latestConsent(SLUG, "+1313555,0188")).toBeNull();
    expect(h.requests).toEqual([]);
  });

  it("a repeated provider SID answers the first row for the same tenant", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.method === "POST") return json([], 201);
      return json([{ ...rawMessage(), tenant_id: TENANT_ID }]);
    });
    const row = await h.store.recordMessage(SLUG, MESSAGE);
    expect(row).toMatchObject({ id: "m-1", slug: SLUG, providerSid: MESSAGE_SID, at: AT });
    const [insert] = data(h.requests);
    expect(insert!.params.get("on_conflict")).toBe("provider_sid");
    expect(insert!.prefer).toContain("resolution=ignore-duplicates");
    expect(insert!.body).toMatchObject({ tenant_id: TENANT_ID, counterpart: CALLER, business_number: BUSINESS });
  });

  it("a provider SID held by another tenant is a conflict, never that tenant's row", async () => {
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      if (req.method === "POST") return json([], 201);
      return json([{ ...rawMessage({ body: "another tenant's text" }), tenant_id: OTHER_TENANT_ID }]);
    });
    await expect(h.store.recordMessage(SLUG, MESSAGE)).rejects.toMatchObject({ kind: "conflict" });
  });

  it("the memory store refuses another tenant's SID the same way", async () => {
    const m = memorySms();
    await m.recordMessage("beta-roofing", MESSAGE);
    await expect(m.recordMessage(SLUG, MESSAGE)).rejects.toMatchObject({ kind: "conflict" });
    expect((await m.recordMessage("beta-roofing", MESSAGE)).slug).toBe("beta-roofing");
  });

  it("messages are newest first and stop at SMS_READ_MAX in pages", async () => {
    let served = 0;
    const h = harness((req) => {
      const t = tenantLookup(req);
      if (t) return t;
      const offset = Number(req.params.get("offset") ?? "0");
      const page = Array.from({ length: offset === 0 ? 1000 : 3 }, (_, i) => rawMessage({ id: `m-${offset + i}`, provider_sid: null }));
      served += page.length;
      return json(page);
    });
    expect(await h.store.messages(SLUG)).toHaveLength(1003);
    const reads = data(h.requests);
    expect(reads.map((r) => r.params.get("offset"))).toEqual(["0", "1000"]);
    expect(reads[0]!.params.get("order")).toBe("at.desc,id.desc");
    expect(reads.every((r) => r.params.get("tenant_id") === `eq.${TENANT_ID}`)).toBe(true);
    expect(served).toBe(1003);
  });

  it("an alert is once per tenant, resource, kind and key: a repeat is null", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([], 201));
    expect(await h.store.recordAlert(SLUG, { resource: "texts", kind: "owner_80", key: "2026-11-01", count: 80, baseline: 100, at: new Date(AT) })).toBeNull();
    const [insert] = data(h.requests);
    expect(insert!.table).toBe(USAGE_ALERTS_TABLE);
    expect(insert!.params.get("on_conflict")).toBe("tenant_id,resource,kind,key");
    const fresh = harness((req) => tenantLookup(req) ?? json([{ id: "a-1", resource: "texts", kind: "spike", key: "2026-11-12", count: 40, baseline: "3.5", at: PG_AT }], 201));
    expect(await fresh.store.recordAlert(SLUG, { resource: "texts", kind: "spike", key: "2026-11-12", count: 40, baseline: 3.5, at: new Date(AT) })).toMatchObject({ baseline: 3.5, key: "2026-11-12" });
  });

  it("spikeAlertsSince reads only spikes inside the window across tenants, joined to each row's own slug, capped", async () => {
    const h = harness(() =>
      json([
        { id: "a-2", resource: "call_minutes", kind: "spike", key: "2026-11-12", count: 90, baseline: "9.5", at: PG_AT, tenants: { slug: "beta-roofing" } },
        { id: "a-1", resource: "texts", kind: "spike", key: "2026-11-11", count: 40, baseline: "3.5", at: PG_AT, tenants: { slug: SLUG } },
      ]),
    );
    const rows = await h.store.spikeAlertsSince(new Date("2026-11-01T00:00:00Z"), 100);
    expect(rows.map((r) => [r.slug, r.resource, r.baseline])).toEqual([
      ["beta-roofing", "call_minutes", 9.5],
      [SLUG, "texts", 3.5],
    ]);
    expect(h.requests).toHaveLength(1);
    const q = h.requests[0]!;
    expect(q.method).toBe("GET");
    expect(q.table).toBe(USAGE_ALERTS_TABLE);
    expect(q.params.get("kind")).toBe("eq.spike");
    expect(q.params.get("at")).toBe("gte.2026-11-01T00:00:00.000Z");
    expect(q.params.get("select")).toContain("tenants!inner(slug)");
    expect(q.params.get("order")).toBe("at.desc,id.desc");
    expect(q.params.get("limit")).toBe("100");
    const none = harness(() => json([]));
    expect(await none.store.spikeAlertsSince(new Date(AT), 0)).toEqual([]);
    expect(none.requests).toEqual([]);
  });

  it("a repeated ledger line answers the first, read back inside the tenant", async () => {
    const first = { id: "l-1", kind: "overage", period_key: "2026-11-01", line_item: "Extra texts", units: 10, unit_cents: 5, amount_cents: 50, billable: true, at: PG_AT };
    const h = harness((req) => tenantLookup(req) ?? (req.method === "POST" ? json([], 201) : json([first])));
    const row = await h.store.recordLedger(SLUG, { kind: "overage", periodKey: "2026-11-01", lineItem: "Extra texts", units: 10, unitCents: 5, billable: true, at: new Date(AT) });
    expect(row).toMatchObject({ id: "l-1", amountCents: 50 });
    const [insert, read] = data(h.requests);
    expect(insert!.table).toBe(USAGE_LEDGER_TABLE);
    expect(insert!.params.get("on_conflict")).toBe("tenant_id,period_key,kind,line_item,discriminator");
    expect(insert!.body).toMatchObject({ amount_cents: 50, discriminator: "" });
    expect(Object.fromEntries(read!.params)).toMatchObject({ tenant_id: `eq.${TENANT_ID}`, discriminator: "eq." });
  });

  it("input is checked before any request, by the memory store's own checks", async () => {
    const h = harness(() => json([]));
    const at = new Date(AT);
    await expect(h.store.createAccount(SLUG, { subaccountSid: "AC123", at })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.setRegistration(SLUG, { status: "rejected", at })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.logStep(SLUG, { step: "number_released", target: BUSINESS, at })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.appendConsent(SLUG, { phone: "555", event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "a".repeat(64), at })).rejects.toMatchObject({ kind: "invalid_request" });
    // The version rule is the application's: a keypress opt in needs a sha256 hex, other sources carry none.
    for (const input of [
      { event: "opt_in", source: "call_keypress", promptVersion: null },
      { event: "opt_in", source: "call_keypress", promptVersion: "ABC" },
      { event: "opt_out", source: "keyword_stop", promptVersion: "a".repeat(64) },
    ] as const) {
      await expect(h.store.appendConsent(SLUG, { phone: CALLER, evidence: "x", at, ...input })).rejects.toMatchObject({ kind: "invalid_request" });
    }
    await expect(h.store.recordMessage(SLUG, { ...MESSAGE, direction: "inbound" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(h.store.recordLedger(SLUG, { kind: "overage", periodKey: "2026-11-01", lineItem: "Twilio texts", units: 1, unitCents: 1, billable: true, at })).rejects.toMatchObject({
      kind: "invalid_request",
    });
    await expect(h.store.recordLedger(SLUG, { kind: "overage", periodKey: "2026-11-01", lineItem: "Texts", units: 1, unitCents: 1, billable: true, at, discriminator: "x".repeat(65) })).rejects.toMatchObject({
      kind: "invalid_request",
    });
    expect(h.requests).toEqual([]);
  });

  it("a missing 0050 table fails as a DbError", async () => {
    const bare = harness((req) => tenantLookup(req) ?? json({ code: "42P01", message: 'relation "sms_messages" does not exist' }, 404));
    await expect(bare.store.messages(SLUG)).rejects.toMatchObject({ name: "DbError" });
  });
});

describe("smsStore wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setStoreDbForTests(null);
    setSmsStoreForTests(null);
  });

  it("files mode keeps one memory store and sends nothing even with the adapter installed", async () => {
    vi.stubEnv("DATA_BACKEND", "files");
    const { db, requests } = scripted(() => json([]));
    setStoreDbForTests(db);
    expect(smsStore()).toBe(smsStore());
    await smsStore().appendConsent(SLUG, { phone: CALLER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: new Date(AT) });
    expect(await smsStore().latestConsent(SLUG, CALLER)).toMatchObject({ event: "opt_out" });
    expect(requests).toEqual([]);
  });

  it("postgres mode with a Db that is not the adapter refuses every call (consent is never kept only in memory)", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(fakeDb());
    await expect(smsStore().account(SLUG)).rejects.toMatchObject({ kind: "not_configured" });
    await expect(smsStore().appendConsent(SLUG, { phone: CALLER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: new Date(AT) })).rejects.toMatchObject({
      kind: "not_configured",
    });
  });

  it("postgres mode with the adapter reads 0050's table; choosing the store sends nothing", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    const { db, requests } = scripted((req) => tenantLookup(req) ?? json([]));
    setStoreDbForTests(db);
    const store = smsStore();
    expect(requests).toEqual([]);
    await store.messages(SLUG);
    expect(requests.map((r) => r.table)).toEqual(["tenants", SMS_MESSAGES_TABLE]);
  });

  it("a test's store wins in postgres mode; reset clears it", () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(scripted(() => json([])).db);
    const mine = memorySms();
    setSmsStoreForTests(mine);
    expect(smsStore()).toBe(mine);
    setSmsStoreForTests(null);
    expect(smsStore()).not.toBe(mine);
  });
});
