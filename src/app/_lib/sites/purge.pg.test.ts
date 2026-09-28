import { createHash } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { claimOwnerIfUnowned } from "@/app/_lib/accounts/claim-owner";
import { SUBSCRIPTION_STATES } from "@/app/_lib/billing/state";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { TENANT_STATUSES } from "@/lib/providers/db/types";
import { purgeBlockers, type SubscriptionEvidence } from "./purge";
import { isCustomer } from "./status";

// Scratch Postgres: 0019, ADR-0014 conditions 1 and 2 held by the database.
// The guard refuses every protected state for the service role and the table
// owner; the purge function is a dry run by default, writes nothing when dry,
// audits each deletion, and never touches suppression; the customer view
// excludes a preview row and agrees with isCustomer on every combination; the
// SQL blockers agree with purgeBlockers; and dropping the trigger turns the
// refusal assertions red. Skips loudly without a cluster.

// Postgres at module load, for the real claim flow below (claim-owner and the
// billing store read DATA_BACKEND once). Every other case here is raw SQL.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("sites/purge.pg.test.ts");

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

interface TenantOpts {
  ageDays?: number;
  purgeInDays?: number;
  status?: string;
  customDomain?: string;
  ownerEmail?: string;
  stripeCustomer?: string;
}

async function tenant(s: ScratchStack, slug: string, o: TenantOpts = {}): Promise<void> {
  const age = o.ageDays ?? 120;
  const purgeIn = o.purgeInDays ?? -30;
  await s.sqlAs(
    "postgres",
    `insert into tenants (org_id, slug, status, created_at, purge_after, custom_domain, owner_email, stripe_customer_id)
     select id, ${q(slug)}, ${q(o.status ?? "preview")}::tenant_status, now() - interval '${age} days', now() + interval '${purgeIn} days',
            ${o.customDomain ? q(o.customDomain) : "null"}, ${o.ownerEmail ? q(o.ownerEmail) : "null"}, ${o.stripeCustomer ? q(o.stripeCustomer) : "null"}
       from organizations where name = 'The North';`,
  );
}

async function sub(s: ScratchStack, slug: string, columns: Record<string, string>): Promise<void> {
  const names = Object.keys(columns);
  await s.sqlAs(
    "postgres",
    `insert into subscriptions (tenant_id, ${names.join(", ")})
     select id, ${names.map((n) => columns[n]).join(", ")} from tenants where slug = ${q(slug)};`,
  );
}

async function exists(s: ScratchStack, slug: string): Promise<boolean> {
  const rows = await s.sql<{ n: number }>(`select count(*)::int as n from tenants where slug = ${q(slug)}`);
  return rows[0]!.n === 1;
}

/** Tries a plain delete as `role`; true when the row survived. */
async function deleteRefused(s: ScratchStack, slug: string, role: string): Promise<boolean> {
  try {
    await s.sqlAs(role, `delete from tenants where slug = ${q(slug)};`);
  } catch {
    // refused
  }
  return exists(s, slug);
}

/** Every protected shape, each a setup on a tenant that is otherwise an expired, unclaimed preview. */
const PROTECTED: readonly { slug: string; label: string; setup: (s: ScratchStack, slug: string) => Promise<void> }[] = [
  ...(["publishing", "live", "paused", "offboarding", "closed"] as const).map((status) => ({
    slug: `st-${status}`,
    label: `status:${status}`,
    setup: (s: ScratchStack, slug: string) => tenant(s, slug, { status }),
  })),
  ...(["claimed", "active", "past_due", "canceled"] as const).map((state) => ({
    slug: `sub-${state.replace("_", "-")}`,
    label: `subscription:${state}`,
    setup: async (s: ScratchStack, slug: string) => {
      await tenant(s, slug);
      await sub(s, slug, { state: q(state) });
    },
  })),
  {
    slug: "none-claim",
    label: "claim",
    setup: async (s, slug) => {
      await tenant(s, slug);
      await sub(s, slug, { state: "'none'", owner_email: "'o@example.com'" });
    },
  },
  {
    slug: "none-receipt",
    label: "billing_history",
    setup: async (s, slug) => {
      await tenant(s, slug);
      await sub(s, slug, { state: "'none'", receipts: `'[{"key":"k"}]'::jsonb` });
    },
  },
  { slug: "domain", label: "custom_domain", setup: (s, slug) => tenant(s, slug, { customDomain: "example-domain.com" }) },
  { slug: "owner", label: "owner", setup: (s, slug) => tenant(s, slug, { ownerEmail: "o@example.com" }) },
  { slug: "stripe", label: "stripe_ids", setup: (s, slug) => tenant(s, slug, { stripeCustomer: "cus_123" }) },
  {
    slug: "session",
    label: "account_session",
    setup: async (s, slug) => {
      await tenant(s, slug);
      await s.sqlAs(
        "postgres",
        `insert into accounts (id, email) values ('acct_sess', 's@example.com') on conflict do nothing;
         insert into account_sessions (account_id, email, tenant_slug, expires_at) values ('acct_sess', 's@example.com', ${q(slug)}, now() + interval '1 day');`,
      );
    },
  },
  {
    slug: "facts",
    label: "confirmed_facts",
    setup: async (s, slug) => {
      await tenant(s, slug);
      await s.sqlAs("postgres", `insert into business_facts (tenant_id, legal_name, display_name) select id, 'Co', 'Co' from tenants where slug = ${q(slug)};`);
    },
  },
  {
    slug: "grant",
    label: "consent_grants",
    setup: async (s, slug) => {
      await tenant(s, slug);
      await s.sqlAs(
        "postgres",
        `insert into consent_grants (tenant_id, class, granted_by, method, evidence)
         select id, 'posts', 'owner@example.com', 'publish_flow', 'I agree' from tenants where slug = ${q(slug)};`,
      );
    },
  },
];

describe.skipIf(!config)("scratch Postgres: 0019, the purge guard (ADR-0014 condition 2, INV-10)", () => {
  const stack = useScratchStack(config);

  it("refuses to delete every protected tenant, for the service role and for the table owner, naming the reason", async () => {
    const s = stack();
    for (const c of PROTECTED) await c.setup(s, c.slug);
    for (const c of PROTECTED) {
      const [row] = await s.sql<{ b: string[] }>(`select tenant_purge_blockers(id) as b from tenants where slug = ${q(c.slug)}`);
      expect(row!.b, c.slug).toContain(c.label);
      expect(await deleteRefused(s, c.slug, "service_role"), `${c.slug} as service_role`).toBe(true);
      expect(await deleteRefused(s, c.slug, "postgres"), `${c.slug} as owner`).toBe(true);
    }
    await expect(s.sqlAs("service_role", `delete from tenants where slug = 'sub-active';`)).rejects.toThrow(/tenant_purge_guard.*subscription:active/);
  }, 60_000);

  it("an unclaimed preview may still be deleted directly, before its window (a removal request is not blocked)", async () => {
    const s = stack();
    await tenant(s, "fresh-prospect", { ageDays: 1, purgeInDays: 89 });
    await sub(s, "fresh-prospect", { state: "'none'" });
    expect(await deleteRefused(s, "fresh-prospect", "service_role")).toBe(false);
  });

  it("closes the side doors: no subscription delete with a claim, no demotion, no truncate", async () => {
    const s = stack();
    await tenant(s, "side", { status: "live" });
    await sub(s, "side", { state: "'claimed'", owner_email: "'o@example.com'" });
    await expect(s.sqlAs("service_role", `delete from subscriptions where tenant_id = (select id from tenants where slug = 'side');`)).rejects.toThrow(
      /tenant_purge_guard/,
    );
    await expect(s.sqlAs("service_role", `update subscriptions set state = 'none' where tenant_id = (select id from tenants where slug = 'side');`)).rejects.toThrow(
      /cannot return to none/,
    );
    await expect(s.sqlAs("service_role", `update tenants set status = 'preview' where slug = 'side';`)).rejects.toThrow(/cannot return to preview/);
    await expect(s.sqlAs("postgres", `truncate tenants cascade;`)).rejects.toThrow(/TRUNCATE is not permitted/);
    await expect(s.sqlAs("postgres", `truncate subscriptions;`)).rejects.toThrow(/TRUNCATE is not permitted/);
    await expect(s.sqlAs("service_role", `truncate subscriptions;`)).rejects.toThrow(/permission denied/);
    expect(await exists(s, "side")).toBe(true);
    // Forward moves still work: the guard refuses demotions only.
    await s.sqlAs("service_role", `update subscriptions set state = 'active' where tenant_id = (select id from tenants where slug = 'side');`);
    await s.sqlAs("service_role", `update tenants set status = 'paused' where slug = 'side';`);
  });
});

describe.skipIf(!config)("scratch Postgres: 0019, purge_unclaimed_previews (INV-10)", () => {
  const stack = useScratchStack(config);

  async function seed(s: ScratchStack): Promise<void> {
    await tenant(s, "expired-plain");
    await s.sqlAs(
      "postgres",
      `insert into sites (tenant_id, version, plan_json, status) select id, 1, '{}'::jsonb, 'ready' from tenants where slug = 'expired-plain';
       insert into site_pages (site_id, path, title, sections)
         select s.id, p, 'T', '[]'::jsonb from sites s join tenants t on t.id = s.tenant_id, unnest(array['/', '/about']) p where t.slug = 'expired-plain';`,
    );
    await tenant(s, "young", { ageDays: 30, purgeInDays: 60 });
    // purge_after already past, but younger than INV-10's 90 days: the floor holds it.
    await tenant(s, "early-window", { ageDays: 30, purgeInDays: -1 });
    await tenant(s, "expired-claimed");
    await sub(s, "expired-claimed", { state: "'claimed'", owner_email: "'o@example.com'" });
    await tenant(s, "expired-receipt");
    await sub(s, "expired-receipt", { state: "'none'", receipts: `'[{"key":"k"}]'::jsonb` });
    await tenant(s, "expired-domain", { customDomain: "held-domain.com" });
    await s.sqlAs("postgres", `insert into outbound_suppressions (normalized_email, reason, source) values ('gone@example.com', 'unsubscribe', 'unsubscribe_page');`);
  }

  const COUNTS = `select json_object_agg(tablename, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::int) as counts
                    from pg_tables where schemaname = 'public'`;
  const DIGEST = `select md5(coalesce(string_agg(t::text, ',' order by t.id), '')) as d from tenants t`;

  it("is a dry run by default, and a dry run writes nothing at all", async () => {
    const s = stack();
    await seed(s);
    const before = { counts: await s.sql(COUNTS), digest: await s.sql(DIGEST) };

    const rows = await s.sql<{ candidate_slug: string; outcome: string; reasons: string[] }>(
      `select candidate_slug, outcome, reasons from purge_unclaimed_previews() order by candidate_slug`,
    );
    expect(rows).toEqual([
      { candidate_slug: "expired-plain", outcome: "would_purge", reasons: [] },
      { candidate_slug: "expired-receipt", outcome: "skipped", reasons: ["billing_history"] },
    ]);
    expect({ counts: await s.sql(COUNTS), digest: await s.sql(DIGEST) }).toEqual(before);
  });

  it("execute, as the service role, purges only the eligible preview, audits it by hash, and leaves suppression and every held tenant", async () => {
    const s = stack();
    await seed(s);
    await s.sqlAs("service_role", `select * from purge_unclaimed_previews(p_execute => true);`);

    const left = await s.sql<{ slug: string }>(`select slug from tenants order by slug`);
    expect(left.map((r) => r.slug)).toEqual(["early-window", "expired-claimed", "expired-domain", "expired-receipt", "young"]);
    expect(await s.sql(`select count(*)::int as n from sites`)).toEqual([{ n: 0 }]);
    expect(await s.sql(`select count(*)::int as n from site_pages`)).toEqual([{ n: 0 }]);
    expect(await s.sql(`select count(*)::int as n from outbound_suppressions`)).toEqual([{ n: 1 }]);
    expect(await s.sql(`select state from subscriptions s join tenants t on t.id = s.tenant_id where t.slug = 'expired-claimed'`)).toEqual([{ state: "claimed" }]);

    const audit = await s.sql<Record<string, unknown>>(
      `select slug_sha256, retention_days, sites_deleted, pages_deleted, media_deleted from tenant_purges`,
    );
    expect(audit).toEqual([
      {
        slug_sha256: createHash("sha256").update("expired-plain").digest("hex"),
        retention_days: 90,
        sites_deleted: 1,
        pages_deleted: 2,
        media_deleted: 0,
      },
    ]);
  });

  it("refuses a null execute flag and a limit outside 1 to 500", async () => {
    const s = stack();
    await expect(s.sqlAs("service_role", `select * from purge_unclaimed_previews(null);`)).rejects.toThrow(/never null/);
    await expect(s.sqlAs("service_role", `select * from purge_unclaimed_previews(false, 0);`)).rejects.toThrow(/between 1 and 500/);
    await expect(s.sqlAs("service_role", `select * from purge_unclaimed_previews(false, 501);`)).rejects.toThrow(/between 1 and 500/);
  });

  it("gives the API roles nothing: no purge, no blockers, no view, no audit; the audit is append only", async () => {
    const s = stack();
    for (const role of ["anon", "authenticated"]) {
      await expect(s.sqlAs(role, `select * from purge_unclaimed_previews();`)).rejects.toThrow(/permission denied/);
      await expect(s.sqlAs(role, `select tenant_purge_blockers(gen_random_uuid());`)).rejects.toThrow(/permission denied/);
      await expect(s.sqlAs(role, `select * from customer_tenants;`)).rejects.toThrow(/permission denied/);
      await expect(s.sqlAs(role, `select * from tenant_purges;`)).rejects.toThrow(/permission denied/);
    }
    await seed(s);
    await s.sqlAs("service_role", `select * from purge_unclaimed_previews(p_execute => true);`);
    await expect(s.sqlAs("service_role", `update tenant_purges set retention_days = 90;`)).rejects.toThrow(/permission denied/);
    await expect(s.sqlAs("service_role", `delete from tenant_purges;`)).rejects.toThrow(/permission denied/);
    await expect(s.sqlAs("postgres", `delete from tenant_purges;`)).rejects.toThrow(/append-only/);
  });
});

describe.skipIf(!config)("scratch Postgres: 0019, customer_tenants (ADR-0014 condition 1)", () => {
  const stack = useScratchStack(config);

  it("excludes a preview row and includes a claimed one", async () => {
    const s = stack();
    await tenant(s, "just-a-preview");
    await tenant(s, "preview-with-none");
    await sub(s, "preview-with-none", { state: "'none'" });
    await tenant(s, "claimed-still-preview");
    await sub(s, "claimed-still-preview", { state: "'claimed'" });
    const rows = await s.sql<{ slug: string; status: string; subscription_state: string }>(
      `select slug, status::text, subscription_state from customer_tenants order by slug`,
    );
    expect(rows).toEqual([{ slug: "claimed-still-preview", status: "preview", subscription_state: "claimed" }]);
  });

  it("agrees with isCustomer on every status and subscription state, with and without a subscription row", async () => {
    const s = stack();
    const expected: string[] = [];
    let i = 0;
    for (const status of TENANT_STATUSES) {
      await tenant(s, `norow-${status}`, { status });
      if (isCustomer(status, "none")) expected.push(`norow-${status}`);
      for (const state of SUBSCRIPTION_STATES) {
        i += 1;
        const slug = `c${i}-${status}-${state.replace("_", "-")}`;
        await tenant(s, slug, { status });
        await sub(s, slug, { state: q(state) });
        if (isCustomer(status, state)) expected.push(slug);
      }
    }
    const rows = await s.sql<{ slug: string }>(`select slug from customer_tenants`);
    expect(rows.map((r) => r.slug).sort()).toEqual(expected.sort());
  }, 60_000);
});

describe.skipIf(!config)("scratch Postgres: files-mode parity, tenant_purge_blockers against purgeBlockers", () => {
  const stack = useScratchStack(config);

  const base: SubscriptionEvidence = {
    state: "none",
    accountId: null,
    ownerEmail: null,
    claimedAt: null,
    receipts: 0,
    processedEventKeys: 0,
    activeSessionId: null,
    startedAt: null,
    publishedAt: null,
  };
  const CASES: readonly (SubscriptionEvidence | null)[] = [
    null,
    base,
    ...SUBSCRIPTION_STATES.map((state) => ({ ...base, state })),
    { ...base, ownerEmail: "o@example.com" },
    { ...base, claimedAt: "2026-09-01T00:00:00.000Z" },
    { ...base, receipts: 2 },
    { ...base, processedEventKeys: 1 },
    { ...base, activeSessionId: "cs_test_1" },
    { ...base, startedAt: "2026-09-01T00:00:00.000Z" },
    { ...base, publishedAt: "2026-09-01T00:00:00.000Z" },
    { ...base, state: "active", ownerEmail: "o@example.com", receipts: 1, startedAt: "2026-09-01T00:00:00.000Z" },
  ];

  function columnsOf(e: SubscriptionEvidence): Record<string, string> {
    const ts = (v: string | null) => (v === null ? "null" : `${q(v)}::timestamptz`);
    return {
      state: q(e.state),
      owner_email: e.ownerEmail === null ? "null" : q(e.ownerEmail),
      claimed_at: ts(e.claimedAt),
      receipts: `'${JSON.stringify(Array.from({ length: e.receipts }, (_, n) => ({ key: `k${n}` })))}'::jsonb`,
      processed_event_keys: `array[${Array.from({ length: e.processedEventKeys }, (_, n) => q(`e${n}`)).join(",")}]::text[]`,
      active_session_id: e.activeSessionId === null ? "null" : q(e.activeSessionId),
      started_at: ts(e.startedAt),
      published_at: ts(e.publishedAt),
    };
  }

  it("names the same blockers, in the same order, for every subscription shape the files backend can hold", async () => {
    const s = stack();
    for (const [n, evidence] of CASES.entries()) {
      const slug = `parity-${n}`;
      await tenant(s, slug);
      if (evidence) await sub(s, slug, columnsOf(evidence));
      const [row] = await s.sql<{ b: string[] }>(`select tenant_purge_blockers(id) as b from tenants where slug = ${q(slug)}`);
      const ts = purgeBlockers({ tenantStatus: "preview", customDomain: null, ownerOnTenant: false, subscription: evidence });
      expect(row!.b, JSON.stringify(evidence)).toEqual(ts);
    }
  }, 60_000);
});

describe.skipIf(!config)("scratch Postgres: the guard's mutation, trigger dropped", () => {
  const stack = useScratchStack(config);

  it("with tenants_purge_guard dropped, the refusal assertions go red; the subscriptions guard and the restrict FK still hold their own cases", async () => {
    const s = stack();
    for (const c of PROTECTED) await c.setup(s, c.slug);
    await s.sqlAs("postgres", `drop trigger tenants_purge_guard on tenants;`);

    const survived: Record<string, boolean> = {};
    for (const c of PROTECTED) survived[c.slug] = await deleteRefused(s, c.slug, "service_role");

    // Red: the tenant trigger alone was protecting these.
    for (const slug of ["st-publishing", "st-live", "st-paused", "st-offboarding", "st-closed", "domain", "owner", "stripe", "facts", "session"]) {
      expect(survived[slug], slug).toBe(false);
    }
    // Defence in depth: the cascade into subscriptions meets subscriptions_purge_guard,
    // and consent_grants' restrict FK refuses on its own.
    for (const slug of ["sub-claimed", "sub-active", "sub-past-due", "sub-canceled", "none-claim", "none-receipt", "grant"]) {
      expect(survived[slug], slug).toBe(true);
    }
  }, 60_000);
});

describe.skipIf(!config)("scratch Postgres: a real claim, past purge_after, is never at risk (ADR-0014 condition 2)", () => {
  const stack = useScratchStack(config);

  it("the claim flow moves a would-purge preview out of the purge, leaves purge_after in the past, and the delete is refused", async () => {
    const s = stack();
    await tenant(s, "claimed-late", { ageDays: 200, purgeInDays: -110 });
    await s.sqlAs("postgres", `insert into accounts (id, email) values ('acct_claimer', 'owner@example.com');`);

    const before = await s.sql<{ candidate_slug: string; outcome: string }>(`select candidate_slug, outcome from purge_unclaimed_previews()`);
    expect(before).toEqual([{ candidate_slug: "claimed-late", outcome: "would_purge" }]);

    // The verify route's own write, through the real stores and adapter.
    const result = await claimOwnerIfUnowned({ slug: "claimed-late", email: "owner@example.com", accountId: "acct_claimer" });
    expect(result.ok).toBe(true);

    // purge_after is untouched by the claim and still 110 days past.
    const [row] = await s.sql<{ past: boolean }>(`select purge_after < now() - interval '100 days' as past from tenants where slug = 'claimed-late'`);
    expect(row!.past).toBe(true);

    expect(await s.sql(`select * from purge_unclaimed_previews()`)).toEqual([]);
    await s.sqlAs("service_role", `select * from purge_unclaimed_previews(p_execute => true);`);
    expect(await exists(s, "claimed-late")).toBe(true);
    await expect(s.sqlAs("service_role", `delete from tenants where slug = 'claimed-late';`)).rejects.toThrow(/subscription:claimed, claim/);
    expect(await s.sql(`select count(*)::int as n from tenant_purges`)).toEqual([{ n: 0 }]);
  }, 60_000);
});
