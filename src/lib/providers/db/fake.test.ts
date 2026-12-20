import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { DbError } from "./errors";
import { FAKE_NORTH_ORG_ID, NORTH_ORG_NAME, fakeDb, type FakeDb } from "./fake";
import type { GenerationOutput, ReceiptRow, SubscriptionFields } from "./types";
import { OPS_SIGNIN_FAILURE_WINDOW_MS } from "./rules";

const T0 = new Date("2026-09-23T12:00:00.000Z");
const clock = (start: Date = T0) => {
  let t = start.getTime();
  return { now: () => new Date(t), advance: (ms: number) => void (t += ms) };
};

const SUPPRESSION_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

function output(overrides: Partial<GenerationOutput> = {}): GenerationOutput {
  return {
    planJson: { pack: "plumbing" },
    channel: "handoff",
    costUsd: 0.2345,
    ms: 1234,
    startedAt: "2026-09-23T11:59:00.000Z",
    finishedAt: "2026-09-23T12:00:00.000Z",
    qaReport: { passed: true, metrics: { words: 900, readingGrade: 7, sections: 6 }, findings: [] },
    pages: [
      { path: "/", title: "Home", sections: [], renderedHtml: "<html>home</html>" },
      { path: "/about", title: "About", sections: [], renderedHtml: "<html>about</html>" },
    ],
    ...overrides,
  };
}

const FIELDS: SubscriptionFields = {
  state: "claimed",
  ownerEmail: "owner@example.com",
  accountId: null,
  claimedAt: "2026-09-23T12:00:00.000Z",
  tier: null,
  startedAt: null,
  billingAnchorDay: null,
  currentPeriodEnd: null,
  canceledAt: null,
  publishedAt: null,
  activeSessionId: null,
  live: null,
};

async function expectDbError(promise: Promise<unknown>, kind: DbError["kind"], constraint?: string | null): Promise<DbError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  const dbError = error as DbError;
  expect(dbError.kind).toBe(kind);
  if (constraint !== undefined) expect(dbError.constraint).toBe(constraint);
  return dbError;
}

function withTenants(...slugs: string[]): FakeDb {
  return fakeDb({ now: clock().now, seed: { tenants: slugs.map((slug) => ({ slug })) } });
}

describe("fakeDb: organizations", () => {
  it("seeds The North by default and resolves it by exact name", async () => {
    const db = fakeDb();
    expect(await db.organizations.getIdByName(NORTH_ORG_NAME)).toBe(FAKE_NORTH_ORG_ID);
    expect(await db.organizations.getIdByName("the north")).toBeNull();
  });
});

describe("fakeDb: tenants", () => {
  it("inserts a prospect in preview with the schema's 90-day purge default", async () => {
    const db = fakeDb({ now: clock().now });
    const { inserted, tenant } = await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "kowalski-plumbing", city: "Toledo" });
    expect(inserted).toBe(true);
    expect(tenant.status).toBe("preview");
    expect(tenant.orgId).toBe(FAKE_NORTH_ORG_ID);
    expect(tenant.purgeAfter).toBe("2026-12-22T12:00:00.000Z");
    expect(await db.tenants.getBySlug("kowalski-plumbing")).toEqual(tenant);
  });

  it("is idempotent by slug: a second insert changes nothing and says so", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "acme-roofing", city: "Akron" });
    const again = await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "acme-roofing", city: "Elsewhere" });
    expect(again.inserted).toBe(false);
    expect(again.tenant.city).toBe("Akron");
    expect(db.counts().tenants).toBe(1);
  });

  it("refuses what the schema refuses: slug shape, unknown org, gbp_live proof", async () => {
    const db = fakeDb();
    await expectDbError(db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "Bad Slug" }), "constraint", "tenants_slug_check");
    await expectDbError(
      db.tenants.insert({ orgId: "00000000-0000-4000-8000-00000000dead", slug: "no-org" }),
      "constraint",
      "tenants_org_id_fkey",
    );
    await expectDbError(
      db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "live-proof", previewProof: { reviews: [{ provenance: "gbp_live" }] } }),
      "constraint",
      "tenants_preview_proof_no_gbp_live",
    );
    expect(db.counts().tenants).toBe(0);
  });

  it("updates preview and lifecycle fields separately; undefined leaves, null clears", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: "acme-roofing", city: "Akron", presentationSeed: "s1" }] } });
    const preview = await db.tenants.updatePreview("acme-roofing", { presentationSeed: null, previewSentAt: "2026-09-24T00:00:00Z" });
    expect(preview.city).toBe("Akron");
    expect(preview.presentationSeed).toBeNull();
    expect(preview.previewSentAt).toBe("2026-09-24T00:00:00.000Z");
    const lifecycle = await db.tenants.updateLifecycle("acme-roofing", { status: "live", ownerEmail: "o@example.com" });
    expect(lifecycle.status).toBe("live");
    expect(lifecycle.presentationSeed).toBeNull();
  });

  it("a preview patch cannot smuggle lifecycle fields through an untyped object", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: "acme-roofing" }] } });
    const sneaky = { city: "Akron", status: "live" } as unknown as Parameters<typeof db.tenants.updatePreview>[1];
    const row = await db.tenants.updatePreview("acme-roofing", sneaky);
    expect(row.status).toBe("preview");
  });

  it("updates on a missing slug are not_found, and an invalid status is refused", async () => {
    const db = withTenants("acme-roofing");
    await expectDbError(db.tenants.updatePreview("nobody-here", { city: "x" }), "not_found");
    await expectDbError(
      db.tenants.updateLifecycle("acme-roofing", { status: "customer" as never }),
      "constraint",
      null,
    );
  });
});

describe("fakeDb: sites", () => {
  it("insertGeneration writes a ready site with its pages, readable by getReady", async () => {
    const db = withTenants("acme-roofing");
    const { inserted, site } = await db.sites.insertGeneration("acme-roofing", output());
    expect(inserted).toBe(true);
    expect(site.status).toBe("ready");
    expect(site.version).toBe(1);
    const ready = await db.sites.getReady("acme-roofing");
    expect(ready?.id).toBe(site.id);
    expect(ready?.pages.map((p) => p.path)).toEqual(["/", "/about"]);
    expect(ready?.pages[0]?.renderedHtml).toBe("<html>home</html>");
  });

  it("first ready wins: a second generation never replaces the served site (ADR-0012, INV-20)", async () => {
    const db = withTenants("acme-roofing");
    const first = await db.sites.insertGeneration("acme-roofing", output());
    const second = await db.sites.insertGeneration("acme-roofing", output({ pages: [{ path: "/", title: "Other", sections: [], renderedHtml: "other" }] }));
    expect(second.inserted).toBe(false);
    expect(second.site.id).toBe(first.site.id);
    expect((await db.sites.getReady("acme-roofing"))?.pages[0]?.renderedHtml).toBe("<html>home</html>");
  });

  it("a staged loser is superseded and gets the winner back", async () => {
    const db = withTenants("acme-roofing");
    const a = await db.sites.beginGeneration("acme-roofing", { startedAt: T0.toISOString() });
    const b = await db.sites.beginGeneration("acme-roofing", { startedAt: T0.toISOString() });
    expect(b.version).toBe(a.version + 1);
    const winner = await db.sites.completeGeneration("acme-roofing", b.id, output());
    const loser = await db.sites.completeGeneration("acme-roofing", a.id, output());
    expect(winner.inserted).toBe(true);
    expect(loser).toEqual({ inserted: false, site: winner.site });
    expect((await db.sites.getLatest("acme-roofing"))?.status).toBe("ready");
  });

  it("completing twice is idempotent", async () => {
    const db = withTenants("acme-roofing");
    const started = await db.sites.beginGeneration("acme-roofing", { startedAt: T0.toISOString() });
    const once = await db.sites.completeGeneration("acme-roofing", started.id, output());
    const twice = await db.sites.completeGeneration("acme-roofing", started.id, output());
    expect(twice).toEqual(once);
  });

  it("tenant scoping: a site id from another tenant matches nothing", async () => {
    const db = withTenants("tenant-aa", "tenant-bb");
    const theirs = await db.sites.beginGeneration("tenant-bb", { startedAt: T0.toISOString() });
    await expectDbError(db.sites.completeGeneration("tenant-aa", theirs.id, output()), "not_found");
    await expectDbError(db.sites.failGeneration("tenant-aa", theirs.id, { error: "x", at: T0.toISOString() }), "not_found");
    await db.sites.insertGeneration("tenant-bb", output());
    expect(await db.sites.getReady("tenant-aa")).toBeNull();
    expect(await db.sites.getLatest("tenant-aa")).toBeNull();
  });

  it("records failures as qa_failed with the next version; a ready site does not hide the latest failure", async () => {
    const db = withTenants("acme-roofing");
    const failed = await db.sites.recordFailure("acme-roofing", { error: "QA gate", at: "2026-09-23T12:01:00Z", qaReport: { findings: [] } });
    expect(failed.status).toBe("qa_failed");
    expect(failed.lastError).toBe("QA gate");
    expect(failed.finishedAt).toBe("2026-09-23T12:01:00.000Z");
    await db.sites.insertGeneration("acme-roofing", output());
    expect((await db.sites.getLatestFailure("acme-roofing"))?.id).toBe(failed.id);
    expect((await db.sites.getReady("acme-roofing"))?.version).toBe(2);
  });

  it("duplicate page paths are refused the way the unique constraint refuses them", async () => {
    const db = withTenants("acme-roofing");
    const page = { path: "/", title: "Home", sections: [], renderedHtml: "x" };
    await expectDbError(db.sites.insertGeneration("acme-roofing", output({ pages: [page, page] })), "conflict", "site_pages_site_id_path_key");
  });

  it("unknown slugs are not_found for writes and null for reads", async () => {
    const db = fakeDb();
    await expectDbError(db.sites.insertGeneration("nobody-here", output()), "not_found");
    expect(await db.sites.getReady("nobody-here")).toBeNull();
    expect(await db.sites.getLatestFailure("nobody-here")).toBeNull();
  });
});

describe("fakeDb: tenants.listForOps derives generation status", () => {
  it("none, generating, failed and ready, prospects included, ordered by slug", async () => {
    const db = fakeDb({
      seed: {
        tenants: [{ slug: "dd-ready" }, { slug: "aa-none" }, { slug: "bb-generating" }, { slug: "cc-failed" }, { slug: "ee-live", status: "live" }],
        sites: [
          { slug: "bb-generating", generating: { startedAt: T0.toISOString() } },
          { slug: "cc-failed", failure: { error: "crash", at: T0.toISOString() } },
          { slug: "dd-ready", failure: { error: "first try", at: T0.toISOString() } },
          { slug: "dd-ready", output: output() },
        ],
      },
    });
    const rows = await db.tenants.listForOps();
    expect(rows.map((r) => [r.slug, r.status, r.generation])).toEqual([
      ["aa-none", "preview", "none"],
      ["bb-generating", "preview", "generating"],
      ["cc-failed", "preview", "failed"],
      ["dd-ready", "preview", "ready"],
      ["ee-live", "live", "none"],
    ]);
    const ready = rows.find((r) => r.slug === "dd-ready");
    expect(ready?.readySite?.pageCount).toBe(2);
    expect(ready?.latestFailure?.lastError).toBe("first try");
  });
});

describe("fakeDb: subscriptions", () => {
  it("upsert writes scalars and never touches the ledgers", async () => {
    const db = withTenants("acme-roofing");
    await db.subscriptions.upsert("acme-roofing", FIELDS);
    expect(await db.subscriptions.appendProcessedEventKey("acme-roofing", "k1")).toEqual({ appended: true });
    const row = await db.subscriptions.upsert("acme-roofing", { ...FIELDS, state: "active", tier: "growth", billingAnchorDay: 23 });
    expect(row.state).toBe("active");
    expect(row.processedEventKeys).toEqual(["k1"]);
    expect((await db.subscriptions.getBySlug("acme-roofing"))?.slug).toBe("acme-roofing");
  });

  it("appends are idempotent by key and updatedAt moves strictly forward", async () => {
    const c = clock();
    const db = fakeDb({ now: c.now, seed: { tenants: [{ slug: "acme-roofing" }] } });
    const first = await db.subscriptions.upsert("acme-roofing", FIELDS);
    expect(await db.subscriptions.appendProcessedEventKey("acme-roofing", "k1")).toEqual({ appended: true });
    expect(await db.subscriptions.appendProcessedEventKey("acme-roofing", "k1")).toEqual({ appended: false });
    const receipt: ReceiptRow = { key: "r1", type: "checkout.completed", at: T0.toISOString(), tier: "growth", priceUsd: tierById("growth").priceUsd, test: true };
    expect(await db.subscriptions.appendReceipt("acme-roofing", receipt)).toEqual({ appended: true });
    expect(await db.subscriptions.appendReceipt("acme-roofing", { ...receipt, priceUsd: 1 })).toEqual({ appended: false });
    const row = await db.subscriptions.getBySlug("acme-roofing");
    expect(row?.receipts).toEqual([receipt]);
    // Same clock millisecond for all three writes, still strictly increasing.
    expect(new Date(row?.updatedAt ?? 0).getTime()).toBe(new Date(first.updatedAt).getTime() + 2);
  });

  it("append before upsert is not_found; upsert on an unknown slug is not_found", async () => {
    const db = withTenants("acme-roofing");
    await expectDbError(db.subscriptions.appendProcessedEventKey("acme-roofing", "k"), "not_found");
    await expectDbError(db.subscriptions.upsert("nobody-here", FIELDS), "not_found");
  });

  it("refuses what the CHECKs and the account foreign key refuse", async () => {
    const db = withTenants("acme-roofing");
    await expectDbError(db.subscriptions.upsert("acme-roofing", { ...FIELDS, billingAnchorDay: 31 }), "constraint", "subscriptions_billing_anchor_day_check");
    await expectDbError(db.subscriptions.upsert("acme-roofing", { ...FIELDS, accountId: "acct_missing" }), "constraint", "subscriptions_account_id_fkey");
  });

  it("listForOps returns every subscription with its slug, sorted", async () => {
    const db = withTenants("zz-last", "aa-first");
    await db.subscriptions.upsert("zz-last", FIELDS);
    await db.subscriptions.upsert("aa-first", FIELDS);
    expect((await db.subscriptions.listForOps()).map((r) => r.slug)).toEqual(["aa-first", "zz-last"]);
  });

  it("sprint hh, 0018: live round-trips true, false and null; a missing or non-boolean flag is refused like postgres", async () => {
    const db = withTenants("acme-roofing");
    for (const live of [true, false, null] as const) {
      expect((await db.subscriptions.upsert("acme-roofing", { ...FIELDS, live })).live).toBe(live);
      expect((await db.subscriptions.getBySlug("acme-roofing"))?.live).toBe(live);
    }
    for (const live of [undefined, "true", 0]) {
      const error = await expectDbError(db.subscriptions.upsert("acme-roofing", { ...FIELDS, live } as unknown as SubscriptionFields), "invalid_request");
      expect(error.op).toBe("subscriptions.upsert");
    }
    expect((await db.subscriptions.getBySlug("acme-roofing"))?.live).toBeNull();
    const seeded = fakeDb({ seed: { tenants: [{ slug: "acme-roofing" }], subscriptions: [{ slug: "acme-roofing", state: "active" }] } });
    expect((await seeded.subscriptions.getBySlug("acme-roofing"))?.live).toBeNull();
  });

  it("sprint hh: invoice.paid receipts append with their own flag; rows the postgres read would refuse are refused here too", async () => {
    const db = withTenants("acme-roofing");
    await db.subscriptions.upsert("acme-roofing", FIELDS);
    const invoice: ReceiptRow = { key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-10-21T12:00:00.000Z", invoiceId: "in_1", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: null, live: true };
    const legacy: ReceiptRow = { key: "r0", type: "checkout.completed", at: T0.toISOString(), tier: "growth", priceUsd: tierById("growth").priceUsd, test: true };
    expect(await db.subscriptions.appendReceipt("acme-roofing", legacy)).toEqual({ appended: true });
    expect(await db.subscriptions.appendReceipt("acme-roofing", { ...invoice, extra: "dropped" } as ReceiptRow)).toEqual({ appended: true });
    expect((await db.subscriptions.getBySlug("acme-roofing"))?.receipts).toEqual([legacy, invoice]);
    const refused: unknown[] = [
      { ...legacy, key: "r1", live: true },
      { ...invoice, key: "k2", live: undefined },
      { ...invoice, key: "k3", amountPaidCents: 1.5 },
      { ...invoice, key: "k4", currency: "US" },
      { ...invoice, key: "k5", invoiceId: "x" },
    ];
    for (const receipt of refused) await expectDbError(db.subscriptions.appendReceipt("acme-roofing", receipt as ReceiptRow), "invalid_request");
    expect((await db.subscriptions.getBySlug("acme-roofing"))?.receipts).toHaveLength(2);
  });

  it("results are copies: mutating one does not reach the store", async () => {
    const db = withTenants("acme-roofing");
    await db.subscriptions.upsert("acme-roofing", FIELDS);
    const row = await db.subscriptions.getBySlug("acme-roofing");
    (row?.processedEventKeys as string[]).push("forged");
    expect((await db.subscriptions.getBySlug("acme-roofing"))?.processedEventKeys).toEqual([]);
  });
});

describe("fakeDb: accounts and sessions", () => {
  const account = { id: "acct_abc", email: "owner@example.com" };
  const session = (overrides: Partial<{ id: string; expiresAt: string; slug: string }> = {}) => ({
    id: SESSION_ID,
    accountId: account.id,
    email: account.email,
    slug: "acme-roofing",
    createdAt: T0.toISOString(),
    expiresAt: "2026-10-23T12:00:00.000Z",
    ...overrides,
  });

  it("account insert is idempotent by id; another id with the same email conflicts", async () => {
    const db = fakeDb();
    expect((await db.accounts.insert(account)).inserted).toBe(true);
    expect((await db.accounts.insert(account)).inserted).toBe(false);
    await expectDbError(db.accounts.insert({ id: "acct_other", email: "OWNER@example.com" }), "conflict", "accounts_email_idx");
    expect((await db.accounts.getByEmail(account.email))?.id).toBe(account.id);
  });

  it("sessions need their account and tenant, and insert is idempotent by id", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: "acme-roofing" }] } });
    await expectDbError(db.sessions.insert(session()), "constraint", "account_sessions_account_id_fkey");
    await db.accounts.insert(account);
    await expectDbError(db.sessions.insert(session({ slug: "nobody-here" })), "constraint", "account_sessions_tenant_slug_fkey");
    expect(await db.sessions.insert(session())).toEqual({ inserted: true });
    expect(await db.sessions.insert(session())).toEqual({ inserted: false });
  });

  it("getLive honors expiry; a malformed id is null, not an error", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: "acme-roofing" }], accounts: [account], sessions: [session()] } });
    expect((await db.sessions.getLive(SESSION_ID, T0))?.slug).toBe("acme-roofing");
    expect(await db.sessions.getLive(SESSION_ID, new Date("2026-10-23T12:00:00.000Z"))).toBeNull();
    expect(await db.sessions.getLive("not-a-uuid'; drop table", T0)).toBeNull();
  });

  it("expire only ever shortens, and deleteExpired is the sessions sweep", async () => {
    const db = fakeDb({ seed: { tenants: [{ slug: "acme-roofing" }], accounts: [account], sessions: [session()] } });
    await db.sessions.expire(SESSION_ID, new Date("2027-01-01T00:00:00Z"));
    expect((await db.sessions.getLive(SESSION_ID, new Date("2026-12-01T00:00:00Z")))).toBeNull();
    await db.sessions.expire(SESSION_ID, T0);
    expect(await db.sessions.getLive(SESSION_ID, T0)).toBeNull();
    expect(db.counts().sessions).toBe(1);
    expect(await db.sessions.deleteExpired(T0)).toEqual({ deleted: 1 });
    expect(db.counts().sessions).toBe(0);
  });
});

describe("fakeDb: interest", () => {
  it("inserts and lists newest first with id as the tiebreak", async () => {
    const db = fakeDb();
    const a = await db.interest.insert({ id: "aaaaaaaa-0000-4000-8000-000000000000", businessName: "A", email: "a@example.com", submittedAt: "2026-09-20T00:00:00Z" });
    const b = await db.interest.insert({ id: "bbbbbbbb-0000-4000-8000-000000000000", businessName: "B", email: "b@example.com", city: "Toledo", submittedAt: "2026-09-22T00:00:00Z" });
    const c = await db.interest.insert({ id: "cccccccc-0000-4000-8000-000000000000", businessName: "C", email: "c@example.com", submittedAt: "2026-09-22T00:00:00Z" });
    expect((await db.interest.listForOps()).map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(b.city).toBe("Toledo");
    expect(a.city).toBeNull();
  });

  it("is idempotent by id and refuses a blank name", async () => {
    const db = fakeDb();
    const row = { id: "aaaaaaaa-0000-4000-8000-000000000000", businessName: "A", email: "a@example.com", submittedAt: T0.toISOString() };
    await db.interest.insert(row);
    await db.interest.insert({ ...row, businessName: "changed" });
    expect((await db.interest.listForOps())[0]?.businessName).toBe("A");
    await expectDbError(db.interest.insert({ businessName: "  ", email: "x@example.com", submittedAt: T0.toISOString() }), "constraint", "interest_submissions_business_name_check");
  });
});

describe("fakeDb: tradeIntake (0028)", () => {
  const request = {
    businessName: "Lakeshore Roofing",
    trade: "roofing",
    website: "https://lakeshoreroofing.com",
    ownerName: "Sam Ortiz",
    email: "sam@example.com",
    phone: "6165550199",
    acceptsTexts: true,
    city: "Holland",
    state: "MI",
    towns: ["Zeeland", "Saugatuck"],
    services: ["Roof replacement", "Roof repair"],
    hours: "Mon to Sat 8am to 5pm",
    emergency: "no" as const,
    license: "2102000123",
    street: "412 Lake St",
    notes: "We also do gutters.",
    consentEmail: true,
    submittedAt: "2026-10-17T14:00:00Z",
  };

  it("round trips every field and lists newest first with id as the tiebreak", async () => {
    const db = fakeDb();
    const a = await db.tradeIntake.insert({ ...request, id: "aaaaaaaa-0000-4000-8000-000000000000", submittedAt: "2026-10-15T00:00:00Z" });
    const b = await db.tradeIntake.insert({ ...request, id: "bbbbbbbb-0000-4000-8000-000000000000" });
    const c = await db.tradeIntake.insert({ ...request, id: "cccccccc-0000-4000-8000-000000000000" });
    const listed = await db.tradeIntake.listForOps();
    expect(listed.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect(listed[0]).toEqual({ ...request, id: c.id, submittedAt: "2026-10-17T14:00:00.000Z" });
    expect(db.counts().tradeIntake).toBe(3);
  });

  it("is idempotent by id", async () => {
    const db = fakeDb();
    const id = "aaaaaaaa-0000-4000-8000-000000000000";
    await db.tradeIntake.insert({ ...request, id });
    await db.tradeIntake.insert({ ...request, id, businessName: "changed" });
    expect((await db.tradeIntake.listForOps()).map((r) => r.businessName)).toEqual(["Lakeshore Roofing"]);
  });

  it("refuses what 0028's CHECKs refuse, by their names", async () => {
    const db = fakeDb();
    for (const column of ["businessName", "trade", "ownerName", "email", "phone", "city"] as const) {
      const name = column.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      await expectDbError(db.tradeIntake.insert({ ...request, [column]: "  " }), "constraint", `trade_intake_requests_${name}_check`);
    }
    await expectDbError(db.tradeIntake.insert({ ...request, services: [] }), "constraint", "trade_intake_requests_services_check");
    await expectDbError(
      db.tradeIntake.insert({ ...request, emergency: "maybe" as unknown as "yes" }),
      "constraint",
      "trade_intake_requests_emergency_check",
    );
    await expectDbError(db.tradeIntake.insert({ ...request, consentEmail: false }), "constraint", "trade_intake_requests_consent_email_check");
    expect(db.counts().tradeIntake).toBe(0);
  });

  it("takes a null state for an old request and refuses one that is not a state (0030)", async () => {
    const db = fakeDb();
    const { state: _state, ...old } = request;
    expect((await db.tradeIntake.insert(old)).state).toBeNull();
    await expectDbError(db.tradeIntake.insert({ ...request, state: "Michigan" }), "constraint", "trade_intake_requests_state_check");
    await expectDbError(db.interest.insert({ businessName: "x", email: "x@example.com", state: "PR", submittedAt: "2026-10-17T14:00:00Z" }), "constraint", "interest_submissions_state_check");
    expect((await db.interest.insert({ businessName: "x", email: "x@example.com", state: "TX", submittedAt: "2026-10-17T14:00:00Z" })).state).toBe("TX");
  });
});

describe("fakeDb: suppressions (INV-25)", () => {
  const event = { id: SUPPRESSION_ID, normalizedEmail: "  Opted.Out@Example.com ", reason: "unsubscribe" as const, source: "unsubscribe_page", occurredAt: T0.toISOString() };

  it("insert is idempotent by id (the backfill's on-conflict-do-nothing)", async () => {
    const db = fakeDb();
    expect(await db.suppressions.insert(event)).toEqual({ inserted: true });
    expect(await db.suppressions.insert(event)).toEqual({ inserted: false });
    expect(await db.suppressions.count()).toBe(1);
  });

  it("exists normalizes on both sides, so casing and whitespace cannot dodge it", async () => {
    const db = fakeDb({ seed: { suppressions: [event] } });
    expect(await db.suppressions.existsByNormalizedEmail("opted.out@example.com")).toBe(true);
    expect(await db.suppressions.existsByNormalizedEmail(" OPTED.OUT@EXAMPLE.COM")).toBe(true);
    expect(await db.suppressions.existsByNormalizedEmail("someone.else@example.com")).toBe(false);
  });

  it("refuses rows 0006's CHECKs refuse", async () => {
    const db = fakeDb();
    await expectDbError(db.suppressions.insert({ ...event, normalizedEmail: "@nope" }), "constraint", "outbound_suppressions_normalized_email_check");
    await expectDbError(db.suppressions.insert({ ...event, source: "Free text about a person" }), "constraint", "outbound_suppressions_source_check");
    await expectDbError(db.suppressions.insert({ ...event, reason: "because" as never }), "constraint", "outbound_suppressions_reason_check");
    expect(await db.suppressions.count()).toBe(0);
  });

  it("missingIds answers about ids the caller holds, and never lists the table", async () => {
    const other = "33333333-3333-4333-8333-333333333333";
    const db = fakeDb({ seed: { suppressions: [event, { ...event, id: other }] } });
    expect(await db.suppressions.missingIds([SUPPRESSION_ID.toUpperCase(), "44444444-4444-4444-8444-444444444444", "torn-file"])).toEqual([
      "44444444-4444-4444-8444-444444444444",
      "torn-file",
    ]);
    expect(await db.suppressions.missingIds([])).toEqual([]);
    expect(Object.keys(db.suppressions).sort()).toEqual(["count", "existsByNormalizedEmail", "insert", "missingIds", "reasonsByNormalizedEmails"]);
  });
});

describe("fakeDb: opsSigninFailures (INV-28 clauses 4 and 5)", () => {
  const HOUR = 60 * 60 * 1000;
  const at = (msFromT0: number) => new Date(T0.getTime() + msFromT0);

  it("has exactly the three methods, and insert takes no argument", () => {
    const db = fakeDb();
    expect(Object.keys(db.opsSigninFailures).sort()).toEqual(["countSince", "deleteExpired", "insert"]);
    expect(db.opsSigninFailures.insert.length).toBe(0);
    expect(db.opsSigninFailures.deleteExpired.length).toBe(0);
  });

  it("insert writes one row stamped by the clock and nothing else anywhere", async () => {
    const c = clock();
    const db = fakeDb({ now: c.now, seed: { tenants: [{ slug: "acme-roofing" }] } });
    const before = db.counts();
    await db.opsSigninFailures.insert();
    c.advance(1);
    await db.opsSigninFailures.insert();
    expect(db.counts()).toEqual({ ...before, opsSigninFailures: 2 });
    expect(await db.opsSigninFailures.countSince(T0)).toBe(2);
    expect(await db.opsSigninFailures.countSince(at(1))).toBe(1);
  });

  it("countSince counts a row exactly at the instant and not one a millisecond before", async () => {
    const db = fakeDb({ seed: { opsSigninFailures: [{ failedAt: at(-1).toISOString() }, { failedAt: T0.toISOString() }, { failedAt: at(1).toISOString() }] } });
    expect(await db.opsSigninFailures.countSince(T0)).toBe(2);
    expect(await db.opsSigninFailures.countSince(at(1))).toBe(1);
    expect(await db.opsSigninFailures.countSince(at(2))).toBe(0);
  });

  it("deleteExpired removes only rows older than 24 hours before the clock", async () => {
    const db = fakeDb({
      now: () => T0,
      seed: {
        opsSigninFailures: [
          { failedAt: at(-25 * HOUR).toISOString() },
          { failedAt: at(-24 * HOUR - 1).toISOString() },
          { failedAt: at(-24 * HOUR).toISOString() },
          { failedAt: at(-1 * HOUR).toISOString() },
        ],
      },
    });
    const since = new Date(T0.getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS);
    expect(db.counts().opsSigninFailures).toBe(4);
    expect(await db.opsSigninFailures.countSince(since)).toBe(2);
    await db.opsSigninFailures.deleteExpired();
    expect(db.counts().opsSigninFailures).toBe(2);
    expect(await db.opsSigninFailures.countSince(new Date(0))).toBe(2);
    await db.opsSigninFailures.deleteExpired();
    expect(db.counts().opsSigninFailures).toBe(2);
  });

  it("the window is 24 hours", () => {
    expect(OPS_SIGNIN_FAILURE_WINDOW_MS).toBe(86_400_000);
  });

  it("an invalid since throws invalid_request, never a count", async () => {
    const db = fakeDb({ seed: { opsSigninFailures: [{ failedAt: T0.toISOString() }] } });
    const error = await expectDbError(db.opsSigninFailures.countSince(new Date(Number.NaN)), "invalid_request");
    expect(error.op).toBe("opsSigninFailures.countSince");
  });
});

describe("the interface exposes exactly eleven deletes and two delete probes: three expired-row sweeps, two request retention purges, two tenant-keyed quote request deletions, one tenant-keyed domain removal, one tenant-keyed offer removal, one tenant-keyed gallery pair removal and one tenant-keyed review customer removal", () => {
  it("no namespace has a delete-shaped method other than the thirteen named", () => {
    const db = fakeDb();
    const deleteShaped: string[] = [];
    for (const [namespace, table] of Object.entries(db)) {
      if (!table || typeof table !== "object") continue;
      for (const method of Object.keys(table)) {
        if (/delete|remove|purge|destroy|drop|truncate|clear/i.test(method)) deleteShaped.push(`${namespace}.${method}`);
      }
    }
    expect(deleteShaped.sort()).toEqual([
      // Issue #39 (0034): the 180 day request retention purge, and the probe
      // that checks the delete grant by deleting a row id nothing holds.
      "interest.canDelete",
      "interest.purgeSubmittedBefore",
      // 0068: the daily throttle sweep drops used-link rows past their own expiry; no caller key.
      "magicLinkUses.deleteExpired",
      "opsSigninFailures.deleteExpired",
      // The owner takes one of their own before and after pairs off the gallery (0041, issue #66),
      // tenant-keyed. The photos stay approved and kept.
      "ownerGallery.remove",
      // The owner takes a past customer off the review request list before their request was claimed
      // (0042, issue #65), tenant-keyed. A row whose request was claimed is kept.
      "reviewCustomers.remove",
      "sessions.deleteExpired",
      // 0025's retention: requests at or past purge_after (ADR-0028 decision 5).
      "siteLeads.deleteExpired",
      // The owner deletes one of his own requests (INV-27), and the operator a
      // requester's requests on one tenant (ll1 retention); both tenant-keyed.
      "siteLeads.deleteForRequester",
      "siteLeads.deleteForTenant",
      // The owner takes down their own offer banner (0037, issue #67), tenant-keyed.
      "siteOffers.remove",
      // The tenant's own domain row, keyed by slug and domain, after Vercel detaches it (ADR-0030).
      "tenantDomains.remove",
      "tradeIntake.canDelete",
      "tradeIntake.purgeSubmittedBefore",
    ]);
  });

  it("the only cross-tenant reads are named listForOps; every other list is one tenant's or the library's", () => {
    const db = fakeDb();
    const lists: string[] = [];
    for (const [namespace, table] of Object.entries(db)) {
      if (!table || typeof table !== "object") continue;
      for (const method of Object.keys(table)) if (/^list/.test(method)) lists.push(`${namespace}.${method}`);
    }
    expect(lists.sort()).toEqual([
      // Owner site change requests: one tenant's history, and the ops queue with request text.
      "changeRequests.listForOpsOpen",
      // The ops view of done requests and the edit that closed each (0040): request text, no customer contact.
      "changeRequests.listForOpsRecentDone",
      "changeRequests.listForTenant",
      // Issue #70 (0043): Command's service lines. The open call times are the
      // library-like calendar and name no tenant; every cross-tenant read is listForOps.
      "commandService.listForOpsBookings",
      "commandService.listForOpsContacts",
      "commandService.listForOpsLandingPages",
      "commandService.listForOpsRefreshes",
      "commandService.listForOpsSlots",
      "commandService.listLandingPages",
      "commandService.listOpenSlots",
      "commandService.listRefreshes",
      // One tenant's confirmations and reports, slug first (0021).
      "factAttestations.listBySlug",
      "factCorrections.listBySlug",
      // One tenant's operator fact edits, slug first (0040).
      "factEdits.listBySlug",
      "interest.listForOps",
      // One tenant's before and after pairs, slug first (0041).
      // Issue #227: one tenant's owner-typed address rows, slug first (0001's fact_attestations).
      "ownerEnteredFacts.listBySlug",
      "ownerGallery.list",
      // The ops view of owner gallery pairs (0041, issue #66): captions and media ids, no customer contact.
      "ownerGallery.listForOps",
      // One link's photos, slug first (0012).
      "ownerMedia.listByRequest",
      // One tenant's photos in one review status, slug first (slice B).
      "ownerMedia.listByStatus",
      // The operator's uploads view: the one cross-tenant owner photo read, fenced (ADR-0017).
      "ownerMedia.listForOps",
      // One tenant's past customers for review requests, slug first (0042).
      "reviewCustomers.list",
      // The review request cron's read (0042, issue #65): sends owed across tenants, name and address only.
      "reviewCustomers.listForOpsDue",
      // One tenant's quote requests for its owner (INV-27), and its undelivered ids (LF3); slug first, LF7 fenced.
      "siteLeads.listForTenant",
      "siteLeads.listUndelivered",
      // The ops view of owner offer banners (0037): offer text and dates, no customer contact.
      "siteOffers.listForOps",
      // One tenant's site_photos action_log rows, slug first (INV-1 amendment).
      "sitePhotoActions.listBySlug",
      // The B3 unnotified alert's read: id, slug, class and time only (INV-8 O6), fenced (ADR-0017).
      "sitePhotoActions.listForOps",
      // The photo holds (0067, issue #257): slug, media id and who held it, fenced (ADR-0017).
      "sitePhotoHolds.listForOps",
      // The library: no tenant column, no customer row (0011), so whole-table reads cross no tenant boundary.
      "stockMedia.listBySlug",
      "stockMedia.listForOps",
      "stockPhotos.listAll",
      "stockPhotos.listApproved",
      "subscriptions.listForOps",
      // The take-down request queue (0039, issue #98): requester contact for ops only, fenced (ADR-0017).
      "takedownRequests.listForOps",
      "tenantDomains.listForOps",
      "tenants.listForOps",
      // /start requests (0028): no tenant exists yet, the operator's read, fenced (ADR-0017).
      "tradeIntake.listForOps",
    ]);
    // The tenant-data lists not named listForOps take the slug first.
    expect(db.stockMedia.listBySlug.length).toBe(1);
    expect(db.factAttestations.listBySlug.length).toBe(1);
    expect(db.factCorrections.listBySlug.length).toBe(1);
    expect(db.ownerMedia.listByRequest.length).toBe(2);
    expect(db.ownerGallery.list.length).toBe(1);
    expect(db.reviewCustomers.list.length).toBe(1);
    expect(db.ownerMedia.listByStatus.length).toBe(2);
    expect(db.sitePhotoActions.listBySlug.length).toBe(1);
    expect(db.siteLeads.listUndelivered.length).toBe(2);
    expect(db.siteLeads.listForTenant.length).toBe(1);
    expect(db.changeRequests.listForTenant.length).toBe(1);
    expect(db.factEdits.listBySlug.length).toBe(1);
  });

  it("the stock tables add no delete: reject and withdraw are status moves", () => {
    const db = fakeDb();
    expect(Object.keys(db.stockPhotos).sort()).toEqual([
      "approve",
      "findByProviderPhoto",
      "getById",
      "insertPending",
      "listAll",
      "listApproved",
      "reject",
      "withdraw",
    ]);
    expect(Object.keys(db.stockMedia).sort()).toEqual(["insertFromLibrary", "listBySlug", "listForOps", "markWithdrawn"]);
  });
});

describe("magicLinkUses (0015): the first consume of a digest wins, every later one loses", () => {
  const HASH = "a".repeat(64);
  const EXPIRES = "2026-09-23T12:15:00.000Z";

  it("true once, then false, and the row is kept", async () => {
    const db = fakeDb();
    expect(await db.magicLinkUses.consume(HASH, EXPIRES)).toBe(true);
    expect(await db.magicLinkUses.consume(HASH, EXPIRES)).toBe(false);
    expect(await db.magicLinkUses.consume(HASH, "2027-01-01T00:00:00.000Z")).toBe(false);
    expect(db.counts().magicLinkUses).toBe(1);
    // Another digest is its own first use.
    expect(await db.magicLinkUses.consume("b".repeat(64), EXPIRES)).toBe(true);
  });

  it("racing consumes of one digest: exactly one is true", async () => {
    const db = fakeDb();
    const results = await Promise.all(Array.from({ length: 25 }, () => db.magicLinkUses.consume(HASH, EXPIRES)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(db.counts().magicLinkUses).toBe(1);
  });

  it("a malformed digest or expiry is invalid_request, stores nothing, and never echoes the value", async () => {
    const db = fakeDb();
    for (const bad of ["A".repeat(64), "a".repeat(63), `${"a".repeat(64)}0`, "", "not hex at all", "g".repeat(64)]) {
      const error = await expectDbError(db.magicLinkUses.consume(bad, EXPIRES), "invalid_request");
      if (bad !== "") expect(error.message).not.toContain(bad);
    }
    await expectDbError(db.magicLinkUses.consume(HASH, "soon"), "invalid_request");
    await expectDbError(db.magicLinkUses.consume(HASH, ""), "invalid_request");
    expect(db.counts().magicLinkUses).toBe(0);
  });
});
