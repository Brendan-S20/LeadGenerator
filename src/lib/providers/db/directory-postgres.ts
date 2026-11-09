import { z } from "zod";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";
import {
  DIRECTORY_LISTINGS_TABLE,
  DIRECTORY_READ_MAX,
  nextOptIn,
  validOptIn,
  validWithdraw,
  type DirectoryCandidate,
  type DirectoryFacts,
  type DirectoryListingRow,
  type DirectoryStore,
} from "./directory";

/**
 * `DirectoryStore` over 0046 (issue #125, ADR-0046). Service role, every
 * write keyed by the tenant's id resolved from its slug; 0046's guard holds
 * the opt-in rules again. Every read is a query: nothing is cached, so a
 * withdrawal or a plan change shows on the next request.
 *
 * Reads only business_facts, tenants and subscriptions.state beside its own
 * table. Never the reviews cache or any other third-party data (INV-6).
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

const LISTING_COLS = "trade, statement, opted_in_by, opted_in_at, withdrawn_at, published_at";
const ListingRaw = z.object({
  trade: z.string(),
  statement: z.string(),
  opted_in_by: z.string(),
  opted_in_at: Timestamp,
  withdrawn_at: Timestamp.nullable(),
  published_at: Timestamp.nullable(),
});

const FACT_COLS = "display_name, phone, city, region, postal_code, service_area, hours, services, licenses, year_founded";
const FactsRaw = z.object({
  display_name: z.string(),
  phone: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  postal_code: z.string().nullable(),
  service_area: z.array(z.string()).nullable(),
  hours: z.record(z.string()).nullable(),
  services: z.array(z.object({ name: z.string(), description: z.string().optional() })).nullable(),
  licenses: z.array(z.object({ kind: z.string(), number: z.string().optional() })).nullable(),
  year_founded: z.number().int().nullable(),
});

/** A one-to-one embed arrives as an object, or as an array from an older PostgREST; either way, the first or none. */
const oneOf = <T extends z.ZodTypeAny>(schema: T) =>
  z
    .union([schema, z.array(schema), z.null()])
    .optional()
    .transform((v): z.infer<T> | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null)));

const CANDIDATE_COLS = `${LISTING_COLS}, tenants!inner(slug, vertical, custom_domain, business_facts(${FACT_COLS}), subscriptions(state))`;
const CandidateRaw = ListingRaw.extend({
  tenants: z.object({
    slug: z.string(),
    vertical: z.string().nullable(),
    custom_domain: z.string().nullable(),
    business_facts: oneOf(FactsRaw),
    subscriptions: oneOf(z.object({ state: z.string() })),
  }),
});

const IdRow = z.object({ id: z.string() });

function toListing(slug: string, raw: z.infer<typeof ListingRaw>): DirectoryListingRow {
  return {
    slug,
    trade: raw.trade,
    statement: raw.statement,
    optedInBy: raw.opted_in_by,
    optedInAt: iso(raw.opted_in_at),
    withdrawnAt: isoOrNull(raw.withdrawn_at),
    publishedAt: isoOrNull(raw.published_at),
  };
}

function toFacts(raw: z.infer<typeof FactsRaw>): DirectoryFacts {
  return {
    displayName: raw.display_name,
    phone: raw.phone,
    city: raw.city,
    region: raw.region,
    postalCode: raw.postal_code,
    serviceArea: raw.service_area ?? [],
    hours: raw.hours,
    services: raw.services ?? [],
    licenses: raw.licenses ?? [],
    yearFounded: raw.year_founded,
  };
}

function toCandidate(raw: z.output<typeof CandidateRaw>): DirectoryCandidate {
  return {
    listing: toListing(raw.tenants.slug, raw),
    vertical: raw.tenants.vertical,
    customDomain: raw.tenants.custom_domain,
    subscriptionState: raw.tenants.subscriptions?.state ?? null,
    facts: raw.tenants.business_facts ? toFacts(raw.tenants.business_facts) : null,
  };
}

type Result = { data: unknown; error: { message: string; code?: string; details?: string; hint?: string } | null; status: number };

export interface PostgresDirectoryOptions extends DbClientOptions {
  readonly client?: DbClient;
}

export function postgresDirectory(options: PostgresDirectoryOptions = {}): DirectoryStore {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${path}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    if (data === null || data === undefined) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return parse(op, IdRow, data).id;
  }

  async function rowFor(op: string, id: string, slug: string): Promise<DirectoryListingRow | null> {
    const { data } = await exec(op, client.from(DIRECTORY_LISTINGS_TABLE).select(LISTING_COLS).eq("tenant_id", id).maybeSingle());
    return data === null || data === undefined ? null : toListing(slug, parse(op, ListingRaw, data));
  }

  return {
    async listingFor(slug) {
      const op = "directory.listingFor";
      try {
        return await rowFor(op, await tenantId(op, slug), slug);
      } catch (error) {
        if (error instanceof DbError && error.kind === "not_found") return null;
        throw error;
      }
    },

    async optIn(slug, raw) {
      const op = "directory.optIn";
      const input = validOptIn(op, raw);
      const id = await tenantId(op, slug);
      const current = await rowFor(op, id, slug);
      const next = nextOptIn(op, slug, current, input);
      const columns = {
        trade: next.trade,
        statement: next.statement,
        opted_in_by: next.optedInBy,
        opted_in_at: next.optedInAt,
        withdrawn_at: next.withdrawnAt,
        published_at: next.publishedAt,
      };
      const query =
        current === null
          ? client.from(DIRECTORY_LISTINGS_TABLE).insert({ tenant_id: id, ...columns }).select(LISTING_COLS).single()
          : client.from(DIRECTORY_LISTINGS_TABLE).update(columns).eq("tenant_id", id).select(LISTING_COLS).single();
      const { data } = await exec(op, query);
      return toListing(slug, parse(op, ListingRaw, data));
    },

    async withdraw(slug, raw) {
      const op = "directory.withdraw";
      const input = validWithdraw(op, raw);
      const id = await tenantId(op, slug);
      const current = await rowFor(op, id, slug);
      if (!current || current.withdrawnAt !== null) throw new DbError("not_found", op, {}, "No opted-in listing for that slug.");
      // 0046 holds withdrawn_at >= opted_in_at; a clock behind the opt-in withdraws at the opt-in.
      const at = input.at.getTime() < new Date(current.optedInAt).getTime() ? current.optedInAt : input.at.toISOString();
      const { data } = await exec(
        op,
        client.from(DIRECTORY_LISTINGS_TABLE).update({ withdrawn_at: at }).eq("tenant_id", id).is("withdrawn_at", null).select(LISTING_COLS),
      );
      const rows = parse(op, z.array(ListingRaw), data ?? []);
      if (rows.length === 0) throw new DbError("not_found", op, {}, "No opted-in listing for that slug.");
      return toListing(slug, rows[0]!);
    },

    async candidates() {
      const op = "directory.candidates";
      const { data } = await exec(
        op,
        client.from(DIRECTORY_LISTINGS_TABLE).select(CANDIDATE_COLS).is("withdrawn_at", null).limit(DIRECTORY_READ_MAX),
      );
      return parse(op, z.array(CandidateRaw), data ?? []).map(toCandidate);
    },

    async candidate(slug) {
      const op = "directory.candidate";
      const { data } = await exec(
        op,
        client.from(DIRECTORY_LISTINGS_TABLE).select(CANDIDATE_COLS).is("withdrawn_at", null).eq("tenants.slug", slug).limit(1),
      );
      const rows = parse(op, z.array(CandidateRaw), data ?? []);
      return rows[0] ? toCandidate(rows[0]) : null;
    },
  };
}
