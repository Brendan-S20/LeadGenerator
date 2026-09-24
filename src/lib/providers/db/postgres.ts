/**
 * The live database adapter: PostgREST through supabase-js, service role.
 * ADR-0005, ADR-0017. Implements `Db` from `./types`.
 *
 * Not exercised against a live project by its author: no service-role key
 * was present when this was written (sprint 2026-09-23-l), so every request
 * shape here is proven only against a scripted `fetch` in `postgres.test.ts`.
 * The first real call is the queen's live verification.
 *
 * Every row that comes back is parsed with zod before it is mapped. A
 * database response is external input, and a column renamed by a later
 * migration should fail loudly here as `malformed_response`, not surface as
 * `undefined` three layers up. Timestamps are normalized to
 * `toISOString()` form so rows compare equal with the fake's.
 *
 * Tenant isolation (ADR-0017): every tenant-scoped query filters on the
 * tenant resolved from the caller's slug, including the writes that are
 * addressed by a row id (`completeGeneration`, `failGeneration`), which also
 * filter on `tenant_id` so a site id from another tenant matches nothing.
 * `opsSigninFailures` is not tenant scoped (INV-28 clause 5, see types.ts).
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizeEmail } from "../outbound/normalize";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest, type UpstreamError } from "./errors";
import { defaultDbLogger, type DbLogger } from "./log";
import { deriveGeneration, isUuid, isValidInstant, opsSigninFailureHorizon, pickLatestFailure, pickReady } from "./rules";
import type {
  AccountRow,
  Db,
  GenerationFailure,
  GenerationOutput,
  GenerationStart,
  InterestRow,
  ReceiptRow,
  SiteRow,
  SiteSummary,
  StoredSiteRow,
  SubscriptionFields,
  SubscriptionRow,
  TenantLifecyclePatch,
  TenantOpsRow,
  TenantPreviewPatch,
  TenantRow,
} from "./types";

/** The Phase 1 table 0007 creates for landing-page interest (platform-engineer). */
export const INTEREST_TABLE = "interest_submissions";

/** INV-28 clause 5's gate-state table, created by 0009 (platform-engineer). */
export const OPS_SIGNIN_FAILURES_TABLE = "ops_signin_failures";

/** PostgREST's default `max-rows` on Supabase. Lists page at this size. */
const PAGE = 1000;
/** Ids per `in.(...)` filter, which rides in the URL. */
const ID_CHUNK = 100;
const CAS_ATTEMPTS = 5;
const VERSION_ATTEMPTS = 3;

export interface PostgresDbOptions extends DbClientOptions {
  /** Injected in tests; built from the env otherwise. */
  client?: DbClient;
  now?: () => Date;
}

// --------------------------------------------------------------- row shapes

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

const TENANT_COLS =
  "id, org_id, slug, status, business_name, city, vertical, preview_facts, preview_proof, presentation_seed, " +
  "preview_sent_at, replied_at, purge_after, lead_id, owner_email, owner_name, custom_domain, created_at, published_at, closed_at";

const TenantRaw = z.object({
  id: z.string(),
  org_id: z.string(),
  slug: z.string(),
  status: z.enum(["preview", "publishing", "live", "paused", "offboarding", "closed"]),
  business_name: z.string().nullable(),
  city: z.string().nullable(),
  vertical: z.string().nullable(),
  preview_facts: z.unknown(),
  preview_proof: z.unknown(),
  presentation_seed: z.string().nullable(),
  preview_sent_at: Timestamp.nullable(),
  replied_at: Timestamp.nullable(),
  purge_after: Timestamp,
  lead_id: z.string().nullable(),
  owner_email: z.string().nullable(),
  owner_name: z.string().nullable(),
  custom_domain: z.string().nullable(),
  created_at: Timestamp,
  published_at: Timestamp.nullable(),
  closed_at: Timestamp.nullable(),
});

function toTenant(raw: z.infer<typeof TenantRaw>): TenantRow {
  return {
    id: raw.id,
    orgId: raw.org_id,
    slug: raw.slug,
    status: raw.status,
    businessName: raw.business_name,
    city: raw.city,
    vertical: raw.vertical,
    previewFacts: raw.preview_facts ?? null,
    previewProof: raw.preview_proof ?? null,
    presentationSeed: raw.presentation_seed,
    previewSentAt: isoOrNull(raw.preview_sent_at),
    repliedAt: isoOrNull(raw.replied_at),
    purgeAfter: iso(raw.purge_after),
    leadId: raw.lead_id,
    ownerEmail: raw.owner_email,
    ownerName: raw.owner_name,
    customDomain: raw.custom_domain,
    createdAt: iso(raw.created_at),
    publishedAt: isoOrNull(raw.published_at),
    closedAt: isoOrNull(raw.closed_at),
  };
}

const SITE_COLS =
  "id, tenant_id, version, status, channel, gen_cost_usd, gen_ms, started_at, finished_at, qa_report, last_error, created_at";

const SiteRaw = z.object({
  id: z.string(),
  tenant_id: z.string(),
  version: z.number().int(),
  status: z.enum(["generating", "qa_failed", "ready", "published", "superseded"]),
  channel: z.string().nullable(),
  // PostgREST renders numeric as a JSON number; a string is tolerated.
  gen_cost_usd: z.union([z.number(), z.string()]).nullable(),
  gen_ms: z.number().int().nullable(),
  started_at: Timestamp.nullable(),
  finished_at: Timestamp.nullable(),
  qa_report: z.unknown(),
  last_error: z.string().nullable(),
  created_at: Timestamp,
});

function toSite(raw: z.infer<typeof SiteRaw>, slug: string): SiteRow {
  const cost = raw.gen_cost_usd === null ? null : Number(raw.gen_cost_usd);
  return {
    id: raw.id,
    tenantId: raw.tenant_id,
    slug,
    version: raw.version,
    status: raw.status,
    channel: raw.channel,
    costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
    ms: raw.gen_ms,
    startedAt: isoOrNull(raw.started_at),
    finishedAt: isoOrNull(raw.finished_at),
    qaReport: raw.qa_report ?? null,
    lastError: raw.last_error,
    createdAt: iso(raw.created_at),
  };
}

const PageRaw = z.object({
  path: z.string(),
  title: z.string(),
  meta: z.unknown(),
  sections: z.unknown(),
  rendered_html: z.string().nullable(),
});

const ReadySiteRaw = SiteRaw.extend({ site_pages: z.array(PageRaw) });

const OpsSiteRaw = SiteRaw.extend({ site_pages: z.array(z.object({ count: z.number().int() })) });
const TenantOpsRaw = TenantRaw.extend({ sites: z.array(OpsSiteRaw) });

const Receipt = z.object({
  key: z.string(),
  type: z.literal("checkout.completed"),
  at: z.string(),
  tier: z.enum(["foundation", "growth", "command"]),
  priceUsd: z.number(),
  test: z.literal(true),
});

const SUB_COLS =
  "tenant_id, state, owner_email, account_id, claimed_at, tier, started_at, billing_anchor_day, current_period_end, " +
  "canceled_at, published_at, active_session_id, processed_event_keys, receipts, updated_at";

const SubRaw = z.object({
  tenant_id: z.string(),
  state: z.enum(["none", "claimed", "active", "past_due", "canceled"]),
  owner_email: z.string().nullable(),
  account_id: z.string().nullable(),
  claimed_at: Timestamp.nullable(),
  tier: z.enum(["foundation", "growth", "command"]).nullable(),
  started_at: Timestamp.nullable(),
  billing_anchor_day: z.number().int().nullable(),
  current_period_end: Timestamp.nullable(),
  canceled_at: Timestamp.nullable(),
  published_at: Timestamp.nullable(),
  active_session_id: z.string().nullable(),
  processed_event_keys: z.array(z.string()),
  receipts: z.array(Receipt),
  updated_at: Timestamp,
});
const SubWithSlugRaw = SubRaw.extend({ tenants: z.object({ slug: z.string() }) });

function toSubscription(raw: z.infer<typeof SubRaw>, slug: string): SubscriptionRow {
  return {
    tenantId: raw.tenant_id,
    slug,
    state: raw.state,
    ownerEmail: raw.owner_email,
    accountId: raw.account_id,
    claimedAt: isoOrNull(raw.claimed_at),
    tier: raw.tier,
    startedAt: isoOrNull(raw.started_at),
    billingAnchorDay: raw.billing_anchor_day,
    currentPeriodEnd: isoOrNull(raw.current_period_end),
    canceledAt: isoOrNull(raw.canceled_at),
    publishedAt: isoOrNull(raw.published_at),
    activeSessionId: raw.active_session_id,
    processedEventKeys: raw.processed_event_keys,
    receipts: raw.receipts as ReceiptRow[],
    updatedAt: iso(raw.updated_at),
  };
}

function subscriptionColumns(fields: SubscriptionFields): Record<string, unknown> {
  return {
    state: fields.state,
    owner_email: fields.ownerEmail,
    account_id: fields.accountId,
    claimed_at: fields.claimedAt,
    tier: fields.tier,
    started_at: fields.startedAt,
    billing_anchor_day: fields.billingAnchorDay,
    current_period_end: fields.currentPeriodEnd,
    canceled_at: fields.canceledAt,
    published_at: fields.publishedAt,
    active_session_id: fields.activeSessionId,
  };
}

const ACCOUNT_COLS = "id, email, created_at";
const AccountRaw = z.object({ id: z.string(), email: z.string(), created_at: Timestamp });
const toAccount = (raw: z.infer<typeof AccountRaw>): AccountRow => ({ id: raw.id, email: raw.email, createdAt: iso(raw.created_at) });

const SESSION_COLS = "id, account_id, email, tenant_slug, created_at, expires_at";
const SessionRaw = z.object({
  id: z.string(),
  account_id: z.string(),
  email: z.string(),
  tenant_slug: z.string(),
  created_at: Timestamp,
  expires_at: Timestamp,
});

const INTEREST_COLS = "id, business_name, email, city, submitted_at";
const InterestRaw = z.object({
  id: z.string(),
  business_name: z.string(),
  email: z.string(),
  city: z.string().nullable(),
  submitted_at: Timestamp,
});
const toInterest = (raw: z.infer<typeof InterestRaw>): InterestRow => ({
  id: raw.id,
  businessName: raw.business_name,
  email: raw.email,
  city: raw.city,
  submittedAt: iso(raw.submitted_at),
});

const IdRow = z.object({ id: z.string() });

/** Only defined keys, renamed. `undefined` leaves a column alone; `null` clears it. */
function patchColumns(patch: object, names: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const column = names[key];
    if (column && value !== undefined) out[column] = value;
  }
  return out;
}

const PREVIEW_COLUMNS: Record<keyof TenantPreviewPatch, string> = {
  businessName: "business_name",
  city: "city",
  vertical: "vertical",
  previewFacts: "preview_facts",
  previewProof: "preview_proof",
  presentationSeed: "presentation_seed",
  previewSentAt: "preview_sent_at",
  repliedAt: "replied_at",
};

const LIFECYCLE_COLUMNS: Record<keyof TenantLifecyclePatch, string> = {
  status: "status",
  ownerEmail: "owner_email",
  ownerName: "owner_name",
  publishedAt: "published_at",
  closedAt: "closed_at",
  purgeAfter: "purge_after",
};

// ------------------------------------------------------------ the adapter

interface Result {
  data: unknown;
  error: UpstreamError | null;
  status: number;
  count?: number | null;
}

export function postgresDb(options: PostgresDbOptions = {}): Db {
  const client = options.client ?? createDbClient(options);
  const log: DbLogger = options.logger ?? defaultDbLogger;
  const now = options.now ?? (() => new Date());

  /** Times and logs one interface operation; every failure leaves as a `DbError`. */
  async function run<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const started = Date.now();
    try {
      const value = await fn();
      log({ event: "db.ok", op, ms: Date.now() - started });
      return value;
    } catch (raw) {
      const error = raw instanceof DbError ? raw : new DbError("malformed_response", op, {}, "unexpected adapter failure");
      log({
        event: "db.error",
        op,
        ms: Date.now() - started,
        errorKind: error.kind,
        ...(error.status !== null ? { status: error.status } : {}),
        ...(error.code !== null ? { code: error.code } : {}),
      });
      throw error;
    }
  }

  async function exec(op: string, query: PromiseLike<Result>): Promise<Result> {
    const result = await query;
    if (result.error) throw fromPostgrest(op, result.error, result.status);
    return result;
  }

  function parse<T>(op: string, schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    // Paths only (column names and indexes). Zod's own messages can quote
    // the received value, which may be a row value.
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${path}.`);
  }

  async function rows<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T[]> {
    const { data } = await exec(op, query);
    return parse(op, z.array(schema), data ?? []);
  }

  async function one<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T | null> {
    const { data } = await exec(op, query);
    return data === null || data === undefined ? null : parse(op, schema, data);
  }

  /** Reads every page of a list query built fresh per page. */
  async function pageAll<T>(op: string, schema: z.ZodType<T>, build: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await rows(op, schema, build(from, from + PAGE - 1));
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }

  async function tenantIdFor(op: string, slug: string): Promise<string> {
    const row = await one(op, IdRow, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    if (!row) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return row.id;
  }

  async function tenantBySlug(op: string, slug: string): Promise<TenantRow | null> {
    const raw = await one(op, TenantRaw, client.from("tenants").select(TENANT_COLS).eq("slug", slug).maybeSingle());
    return raw ? toTenant(raw) : null;
  }

  async function patchTenant(op: string, slug: string, columns: Record<string, unknown>): Promise<TenantRow> {
    if (Object.keys(columns).length === 0) {
      const current = await tenantBySlug(op, slug);
      if (!current) throw new DbError("not_found", op, {}, "No tenant for that slug.");
      return current;
    }
    const updated = await rows(op, TenantRaw, client.from("tenants").update(columns).eq("slug", slug).select(TENANT_COLS));
    const first = updated[0];
    if (!first) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return toTenant(first);
  }

  // ---- sites helpers

  async function siteById(op: string, tenantId: string, siteId: string, slug: string): Promise<SiteRow | null> {
    if (!isUuid(siteId)) return null;
    const raw = await one(
      op,
      SiteRaw,
      client.from("sites").select(SITE_COLS).eq("id", siteId).eq("tenant_id", tenantId).maybeSingle(),
    );
    return raw ? toSite(raw, slug) : null;
  }

  async function readySites(op: string, tenantId: string, slug: string): Promise<SiteRow[]> {
    const raws = await rows(
      op,
      SiteRaw,
      client.from("sites").select(SITE_COLS).eq("tenant_id", tenantId).eq("status", "ready").order("version", { ascending: true }),
    );
    return raws.map((raw) => toSite(raw, slug));
  }

  async function begin(op: string, slug: string, tenantId: string, start: GenerationStart): Promise<SiteRow> {
    for (let attempt = 1; ; attempt += 1) {
      const latest = await one(
        op,
        z.object({ version: z.number().int() }),
        client.from("sites").select("version").eq("tenant_id", tenantId).order("version", { ascending: false }).limit(1).maybeSingle(),
      );
      const id = randomUUID();
      try {
        const inserted = await rows(
          op,
          SiteRaw,
          client
            .from("sites")
            .upsert(
              {
                id,
                tenant_id: tenantId,
                version: (latest?.version ?? 0) + 1,
                status: "generating",
                plan_json: {},
                started_at: start.startedAt,
                channel: start.channel ?? null,
              },
              { onConflict: "id", ignoreDuplicates: true },
            )
            .select(SITE_COLS),
        );
        const row = inserted[0] ? toSite(inserted[0], slug) : await siteById(op, tenantId, id, slug);
        if (!row) throw new DbError("malformed_response", op, {}, "Inserted site row was not returned.");
        return row;
      } catch (error) {
        // Two writers took the same next version; take the one after it.
        const versionRace = error instanceof DbError && error.kind === "conflict" && attempt < VERSION_ATTEMPTS;
        if (!versionRace) throw error;
      }
    }
  }

  async function supersede(op: string, tenantId: string, siteId: string, output: GenerationOutput): Promise<void> {
    await exec(
      op,
      client
        .from("sites")
        .update({ status: "superseded", ...generationColumns(output) })
        .eq("id", siteId)
        .eq("tenant_id", tenantId)
        .eq("status", "generating"),
    );
  }

  async function complete(
    op: string,
    slug: string,
    tenantId: string,
    siteId: string,
    output: GenerationOutput,
  ): Promise<{ inserted: boolean; site: SiteRow }> {
    const mine = await siteById(op, tenantId, siteId, slug);
    if (!mine) throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
    if (mine.status === "ready") return { inserted: true, site: mine };
    if (mine.status === "superseded") {
      const served = pickReady(await readySites(op, tenantId, slug));
      if (served) return { inserted: false, site: served };
    }
    if (mine.status !== "generating") throw new DbError("not_found", op, {}, "That site is not generating.");

    if (output.pages.length > 0) {
      await exec(
        op,
        client.from("site_pages").upsert(
          output.pages.map((page) => ({
            id: randomUUID(),
            site_id: siteId,
            path: page.path,
            title: page.title,
            meta: page.meta ?? {},
            sections: page.sections,
            rendered_html: page.renderedHtml,
          })),
          { onConflict: "site_id,path", ignoreDuplicates: true },
        ),
      );
    }

    // First ready wins (ADR-0012 decision 2). Checked after the pages are
    // written so the window before the flip is one round trip.
    const existing = pickReady(await readySites(op, tenantId, slug));
    if (existing && existing.id !== siteId) {
      await supersede(op, tenantId, siteId, output);
      return { inserted: false, site: existing };
    }

    try {
      await exec(
        op,
        client
          .from("sites")
          .update({ status: "ready", ...generationColumns(output) })
          .eq("id", siteId)
          .eq("tenant_id", tenantId)
          .eq("status", "generating"),
      );
    } catch (error) {
      // A future partial unique index on one ready row per tenant refuses
      // the loser here; treat it exactly like the pre-check.
      if (!(error instanceof DbError && error.kind === "conflict")) throw error;
      await supersede(op, tenantId, siteId, output);
      const served = pickReady(await readySites(op, tenantId, slug));
      if (!served) throw error;
      return { inserted: false, site: served };
    }

    const ready = await readySites(op, tenantId, slug);
    const winner = pickReady(ready);
    if (winner && winner.id !== siteId) {
      await exec(op, client.from("sites").update({ status: "superseded" }).eq("id", siteId).eq("tenant_id", tenantId));
      return { inserted: false, site: winner };
    }
    const settled = await siteById(op, tenantId, siteId, slug);
    if (!settled) throw new DbError("malformed_response", op, {}, "Completed site row was not returned.");
    return { inserted: true, site: settled };
  }

  async function fail(op: string, slug: string, tenantId: string, siteId: string, failure: GenerationFailure): Promise<SiteRow> {
    const columns: Record<string, unknown> = {
      status: "qa_failed",
      last_error: failure.error,
      finished_at: failure.at,
      qa_report: failure.qaReport ?? null,
    };
    if (failure.planJson !== undefined) columns["plan_json"] = failure.planJson;
    if (failure.channel !== undefined) columns["channel"] = failure.channel;
    if (failure.startedAt !== undefined) columns["started_at"] = failure.startedAt;

    const updated = await rows(
      op,
      SiteRaw,
      client
        .from("sites")
        .update(columns)
        .eq("id", siteId)
        .eq("tenant_id", tenantId)
        .eq("status", "generating")
        .select(SITE_COLS),
    );
    if (updated[0]) return toSite(updated[0], slug);
    const current = await siteById(op, tenantId, siteId, slug);
    if (current?.status === "qa_failed") return current;
    throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
  }

  // ---- subscriptions helpers

  const LedgerRaw = z.object({
    tenant_id: z.string(),
    processed_event_keys: z.array(z.string()),
    receipts: z.array(Receipt),
    updated_at: z.string(),
  });

  /**
   * Grow-only append with compare-and-set on `updated_at`: read the ledger,
   * return early if the entry is present, else write the extended array
   * only if `updated_at` is still what was read. `updated_at` moves strictly
   * forward on every append, so two appends in the same millisecond cannot
   * both pass the check.
   */
  async function appendLedger(
    op: string,
    slug: string,
    has: (ledger: z.infer<typeof LedgerRaw>) => boolean,
    extend: (ledger: z.infer<typeof LedgerRaw>) => Record<string, unknown>,
  ): Promise<{ appended: boolean }> {
    for (let attempt = 1; attempt <= CAS_ATTEMPTS; attempt += 1) {
      const ledger = await one(
        op,
        LedgerRaw,
        client
          .from("subscriptions")
          .select("tenant_id, processed_event_keys, receipts, updated_at, tenants!inner(slug)")
          .eq("tenants.slug", slug)
          .maybeSingle(),
      );
      if (!ledger) throw new DbError("not_found", op, {}, "No subscription for that slug.");
      if (has(ledger)) return { appended: false };

      const previous = new Date(ledger.updated_at).getTime();
      const next = new Date(Math.max(now().getTime(), previous + 1)).toISOString();
      const written = await rows(
        op,
        z.object({ tenant_id: z.string() }),
        client
          .from("subscriptions")
          .update({ ...extend(ledger), updated_at: next })
          .eq("tenant_id", ledger.tenant_id)
          .eq("updated_at", ledger.updated_at)
          .select("tenant_id"),
      );
      if (written.length === 1) return { appended: true };
    }
    throw new DbError("conflict", op, {}, "The ledger kept changing under the append; retry later.");
  }

  // ---- the interface

  return {
    kind: "postgres",

    organizations: {
      getIdByName: (name) =>
        run("organizations.getIdByName", async () => {
          const found = await rows(
            "organizations.getIdByName",
            IdRow,
            client.from("organizations").select("id").eq("name", name).order("created_at", { ascending: true }).limit(1),
          );
          return found[0]?.id ?? null;
        }),
    },

    tenants: {
      getBySlug: (slug) => run("tenants.getBySlug", () => tenantBySlug("tenants.getBySlug", slug)),

      insert: (input) =>
        run("tenants.insert", async () => {
          const op = "tenants.insert";
          const row: Record<string, unknown> = {
            id: randomUUID(),
            org_id: input.orgId,
            slug: input.slug,
            status: "preview",
            business_name: input.businessName ?? null,
            city: input.city ?? null,
            vertical: input.vertical ?? null,
            preview_facts: input.previewFacts ?? null,
            preview_proof: input.previewProof ?? null,
            presentation_seed: input.presentationSeed ?? null,
            lead_id: input.leadId ?? null,
          };
          if (input.purgeAfter !== undefined) row["purge_after"] = input.purgeAfter;
          const inserted = await rows(
            op,
            TenantRaw,
            client.from("tenants").upsert(row, { onConflict: "slug", ignoreDuplicates: true }).select(TENANT_COLS),
          );
          if (inserted[0]) return { inserted: true, tenant: toTenant(inserted[0]) };
          const existing = await tenantBySlug(op, input.slug);
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the slug.");
          return { inserted: false, tenant: existing };
        }),

      updatePreview: (slug, patch) =>
        run("tenants.updatePreview", () => patchTenant("tenants.updatePreview", slug, patchColumns(patch, PREVIEW_COLUMNS))),

      updateLifecycle: (slug, patch) =>
        run("tenants.updateLifecycle", () => patchTenant("tenants.updateLifecycle", slug, patchColumns(patch, LIFECYCLE_COLUMNS))),

      listForOps: () =>
        run("tenants.listForOps", async () => {
          const raws = await pageAll("tenants.listForOps", TenantOpsRaw, (from, to) =>
            client
              .from("tenants")
              .select(`${TENANT_COLS}, sites(${SITE_COLS}, site_pages(count))`)
              .order("slug", { ascending: true })
              .range(from, to),
          );
          return raws.map((raw): TenantOpsRow => {
            const tenant = toTenant(raw);
            const sites: SiteSummary[] = raw.sites.map((site) => ({
              ...toSite(site, tenant.slug),
              pageCount: site.site_pages[0]?.count ?? 0,
            }));
            return { ...tenant, ...deriveGeneration(sites) };
          });
        }),
    },

    sites: {
      beginGeneration: (slug, start) =>
        run("sites.beginGeneration", async () => {
          const op = "sites.beginGeneration";
          return begin(op, slug, await tenantIdFor(op, slug), start);
        }),

      completeGeneration: (slug, siteId, output) =>
        run("sites.completeGeneration", async () => {
          const op = "sites.completeGeneration";
          return complete(op, slug, await tenantIdFor(op, slug), siteId, output);
        }),

      failGeneration: (slug, siteId, failure) =>
        run("sites.failGeneration", async () => {
          const op = "sites.failGeneration";
          const tenantId = await tenantIdFor(op, slug);
          if (!isUuid(siteId)) throw new DbError("not_found", op, {}, "No generating site with that id for that tenant.");
          return fail(op, slug, tenantId, siteId, failure);
        }),

      insertGeneration: (slug, output) =>
        run("sites.insertGeneration", async () => {
          const op = "sites.insertGeneration";
          const tenantId = await tenantIdFor(op, slug);
          const served = pickReady(await readySites(op, tenantId, slug));
          if (served) return { inserted: false, site: served };
          const started = await begin(op, slug, tenantId, { startedAt: output.startedAt, channel: output.channel });
          return complete(op, slug, tenantId, started.id, output);
        }),

      recordFailure: (slug, failure) =>
        run("sites.recordFailure", async () => {
          const op = "sites.recordFailure";
          const tenantId = await tenantIdFor(op, slug);
          const start: GenerationStart = {
            startedAt: failure.startedAt ?? failure.at,
            ...(failure.channel !== undefined ? { channel: failure.channel } : {}),
          };
          const started = await begin(op, slug, tenantId, start);
          return fail(op, slug, tenantId, started.id, failure);
        }),

      getReady: (slug) =>
        run("sites.getReady", async () => {
          const raw = await one(
            "sites.getReady",
            ReadySiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug), site_pages(path, title, meta, sections, rendered_html)`)
              .eq("tenants.slug", slug)
              .eq("status", "ready")
              .order("version", { ascending: true })
              .limit(1)
              .maybeSingle(),
          );
          if (!raw) return null;
          const site: StoredSiteRow = {
            ...toSite(raw, slug),
            pages: raw.site_pages
              .map((page) => ({
                path: page.path,
                title: page.title,
                meta: page.meta ?? {},
                sections: page.sections ?? null,
                renderedHtml: page.rendered_html,
              }))
              .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
          };
          return site;
        }),

      getLatest: (slug) =>
        run("sites.getLatest", async () => {
          const raws = await rows(
            "sites.getLatest",
            SiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .order("version", { ascending: false })
              .limit(1),
          );
          return raws[0] ? toSite(raws[0], slug) : null;
        }),

      getLatestFailure: (slug) =>
        run("sites.getLatestFailure", async () => {
          const raws = await rows(
            "sites.getLatestFailure",
            SiteRaw,
            client
              .from("sites")
              .select(`${SITE_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .eq("status", "qa_failed")
              .order("version", { ascending: false })
              .limit(1),
          );
          const latest = pickLatestFailure(raws);
          return latest ? toSite(latest, slug) : null;
        }),
    },

    subscriptions: {
      getBySlug: (slug) =>
        run("subscriptions.getBySlug", async () => {
          const raw = await one(
            "subscriptions.getBySlug",
            SubRaw,
            client.from("subscriptions").select(`${SUB_COLS}, tenants!inner(slug)`).eq("tenants.slug", slug).maybeSingle(),
          );
          return raw ? toSubscription(raw, slug) : null;
        }),

      upsert: (slug, fields) =>
        run("subscriptions.upsert", async () => {
          const op = "subscriptions.upsert";
          const tenantId = await tenantIdFor(op, slug);
          const written = await rows(
            op,
            SubRaw,
            client
              .from("subscriptions")
              .upsert(
                { tenant_id: tenantId, ...subscriptionColumns(fields), updated_at: now().toISOString() },
                { onConflict: "tenant_id" },
              )
              .select(SUB_COLS),
          );
          const first = written[0];
          if (!first) throw new DbError("malformed_response", op, {}, "Upserted subscription row was not returned.");
          return toSubscription(first, slug);
        }),

      appendProcessedEventKey: (slug, key) =>
        run("subscriptions.appendProcessedEventKey", () =>
          appendLedger(
            "subscriptions.appendProcessedEventKey",
            slug,
            (ledger) => ledger.processed_event_keys.includes(key),
            (ledger) => ({ processed_event_keys: [...ledger.processed_event_keys, key] }),
          ),
        ),

      appendReceipt: (slug, receipt) =>
        run("subscriptions.appendReceipt", () =>
          appendLedger(
            "subscriptions.appendReceipt",
            slug,
            (ledger) => ledger.receipts.some((r) => r.key === receipt.key),
            (ledger) => ({ receipts: [...ledger.receipts, receipt] }),
          ),
        ),

      listForOps: () =>
        run("subscriptions.listForOps", async () => {
          const raws = await pageAll("subscriptions.listForOps", SubWithSlugRaw, (from, to) =>
            client
              .from("subscriptions")
              .select(`${SUB_COLS}, tenants!inner(slug)`)
              .order("tenant_id", { ascending: true })
              .range(from, to),
          );
          return raws
            .map((raw) => toSubscription(raw, raw.tenants.slug))
            .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
        }),
    },

    accounts: {
      getById: (id) =>
        run("accounts.getById", async () => {
          const raw = await one("accounts.getById", AccountRaw, client.from("accounts").select(ACCOUNT_COLS).eq("id", id).maybeSingle());
          return raw ? toAccount(raw) : null;
        }),

      getByEmail: (email) =>
        run("accounts.getByEmail", async () => {
          const raw = await one(
            "accounts.getByEmail",
            AccountRaw,
            client.from("accounts").select(ACCOUNT_COLS).eq("email", email).maybeSingle(),
          );
          return raw ? toAccount(raw) : null;
        }),

      insert: (input) =>
        run("accounts.insert", async () => {
          const op = "accounts.insert";
          const row: Record<string, unknown> = { id: input.id, email: input.email };
          if (input.createdAt !== undefined) row["created_at"] = input.createdAt;
          const inserted = await rows(
            op,
            AccountRaw,
            client.from("accounts").upsert(row, { onConflict: "id", ignoreDuplicates: true }).select(ACCOUNT_COLS),
          );
          if (inserted[0]) return { inserted: true, account: toAccount(inserted[0]) };
          const existing = await one(op, AccountRaw, client.from("accounts").select(ACCOUNT_COLS).eq("id", input.id).maybeSingle());
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the id.");
          return { inserted: false, account: toAccount(existing) };
        }),
    },

    sessions: {
      insert: (session) =>
        run("sessions.insert", async () => {
          const inserted = await rows(
            "sessions.insert",
            IdRow,
            client
              .from("account_sessions")
              .upsert(
                {
                  id: session.id,
                  account_id: session.accountId,
                  email: session.email,
                  tenant_slug: session.slug,
                  created_at: session.createdAt,
                  expires_at: session.expiresAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select("id"),
          );
          return { inserted: inserted.length === 1 };
        }),

      getLive: (id, at) =>
        run("sessions.getLive", async () => {
          if (!isUuid(id)) return null;
          const raw = await one(
            "sessions.getLive",
            SessionRaw,
            client
              .from("account_sessions")
              .select(SESSION_COLS)
              .eq("id", id)
              .gt("expires_at", (at ?? now()).toISOString())
              .maybeSingle(),
          );
          if (!raw) return null;
          return {
            id: raw.id,
            accountId: raw.account_id,
            email: raw.email,
            slug: raw.tenant_slug,
            createdAt: iso(raw.created_at),
            expiresAt: iso(raw.expires_at),
          };
        }),

      expire: (id, at) =>
        run("sessions.expire", async () => {
          if (!isUuid(id)) return;
          const when = (at ?? now()).toISOString();
          await exec("sessions.expire", client.from("account_sessions").update({ expires_at: when }).eq("id", id).gt("expires_at", when));
        }),

      deleteExpired: (at) =>
        run("sessions.deleteExpired", async () => {
          const result = await exec(
            "sessions.deleteExpired",
            client
              .from("account_sessions")
              .delete({ count: "exact" })
              .lte("expires_at", (at ?? now()).toISOString()),
          );
          return { deleted: result.count ?? 0 };
        }),
    },

    interest: {
      insert: (input) =>
        run("interest.insert", async () => {
          const op = "interest.insert";
          const id = input.id ?? randomUUID();
          const inserted = await rows(
            op,
            InterestRaw,
            client
              .from(INTEREST_TABLE)
              .upsert(
                {
                  id,
                  business_name: input.businessName,
                  email: input.email,
                  city: input.city ?? null,
                  submitted_at: input.submittedAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select(INTEREST_COLS),
          );
          if (inserted[0]) return toInterest(inserted[0]);
          const existing = await one(op, InterestRaw, client.from(INTEREST_TABLE).select(INTEREST_COLS).eq("id", id).maybeSingle());
          if (!existing) throw new DbError("malformed_response", op, {}, "Insert was ignored but no row holds the id.");
          return toInterest(existing);
        }),

      listForOps: () =>
        run("interest.listForOps", async () => {
          const raws = await pageAll("interest.listForOps", InterestRaw, (from, to) =>
            client
              .from(INTEREST_TABLE)
              .select(INTEREST_COLS)
              .order("submitted_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to),
          );
          return raws.map(toInterest);
        }),
    },

    suppressions: {
      insert: (event) =>
        run("suppressions.insert", async () => {
          const inserted = await rows(
            "suppressions.insert",
            IdRow,
            client
              .from("outbound_suppressions")
              // ignore-duplicates, never merge: a merge is an UPDATE, which
              // 0006's trigger refuses (ADR-0017 decision 4).
              .upsert(
                {
                  id: event.id,
                  normalized_email: normalizeEmail(event.normalizedEmail),
                  reason: event.reason,
                  source: event.source,
                  occurred_at: event.occurredAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select("id"),
          );
          return { inserted: inserted.length === 1 };
        }),

      existsByNormalizedEmail: (email) =>
        run("suppressions.existsByNormalizedEmail", async () => {
          const found = await rows(
            "suppressions.existsByNormalizedEmail",
            IdRow,
            client.from("outbound_suppressions").select("id").eq("normalized_email", normalizeEmail(email)).limit(1),
          );
          return found.length > 0;
        }),

      count: () =>
        run("suppressions.count", async () => {
          const result = await exec(
            "suppressions.count",
            client.from("outbound_suppressions").select("id", { count: "exact", head: true }),
          );
          if (typeof result.count !== "number") {
            throw new DbError("malformed_response", "suppressions.count", {}, "No count in the response.");
          }
          return result.count;
        }),

      missingIds: (ids) =>
        run("suppressions.missingIds", async () => {
          const wanted = [...new Set(ids)];
          const queryable = wanted.filter(isUuid);
          const present = new Set<string>();
          for (let i = 0; i < queryable.length; i += ID_CHUNK) {
            const chunk = queryable.slice(i, i + ID_CHUNK);
            const found = await rows(
              "suppressions.missingIds",
              IdRow,
              client.from("outbound_suppressions").select("id").in("id", chunk),
            );
            for (const row of found) present.add(row.id.toLowerCase());
          }
          return wanted.filter((id) => !present.has(id.toLowerCase())).sort();
        }),
    },

    // INV-28 clause 5. No slug, no row values in or out: see the interface.
    opsSigninFailures: {
      countSince: (since) =>
        run("opsSigninFailures.countSince", async () => {
          const op = "opsSigninFailures.countSince";
          if (!isValidInstant(since)) throw new DbError("invalid_request", op, {}, "since is not a valid instant.");
          const result = await exec(
            op,
            client
              .from(OPS_SIGNIN_FAILURES_TABLE)
              .select("id", { count: "exact", head: true })
              .gte("failed_at", since.toISOString()),
          );
          // A missing count is a failure, never zero: zero would admit a guess.
          if (typeof result.count !== "number") throw new DbError("malformed_response", op, {}, "No count in the response.");
          return result.count;
        }),

      insert: () =>
        run("opsSigninFailures.insert", async () => {
          // An empty object: PostgREST inserts one row of column defaults.
          // No Prefer resolution, so `resilientFetch` sends it exactly once.
          await exec("opsSigninFailures.insert", client.from(OPS_SIGNIN_FAILURES_TABLE).insert({}));
        }),

      deleteExpired: () =>
        run("opsSigninFailures.deleteExpired", async () => {
          await exec(
            "opsSigninFailures.deleteExpired",
            client.from(OPS_SIGNIN_FAILURES_TABLE).delete().lt("failed_at", opsSigninFailureHorizon(now()).toISOString()),
          );
        }),
    },
  };
}

function generationColumns(output: GenerationOutput): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    plan_json: output.planJson,
    channel: output.channel,
    gen_cost_usd: output.costUsd,
    gen_ms: Math.round(output.ms),
    started_at: output.startedAt,
    finished_at: output.finishedAt,
    qa_report: output.qaReport,
  };
  if (output.theme !== undefined) columns["theme"] = output.theme;
  return columns;
}
