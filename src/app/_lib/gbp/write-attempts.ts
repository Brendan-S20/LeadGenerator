import { z } from "zod";
import { storeDb, selectDataBackend } from "@/app/_lib/data-backend";
import { DbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import type { ProfileField } from "@/lib/providers/gbp";
import type { GbpStore } from "./store";

/**
 * Issue #64: the durable record of a call that may have changed a profile
 * (`profile_write_attempts`, migration 0091, NOT APPLIED). Written just before
 * the call, removed once the write is logged, or is known not to have
 * happened. While one is open no other write to that location is made
 * (`./write-recovery.ts` settles it by reading Google).
 *
 * It holds our own values only, never anything Google showed (INV-6). With the
 * table missing `check` says so and `open` throws, so nothing is written to a
 * profile without its record.
 */

export interface AttemptChange {
  readonly field: ProfileField;
  readonly label: string;
  readonly after: string;
}

export interface ProfileWriteAttempt {
  readonly attemptId: string;
  readonly tenantSlug: string;
  readonly locationId: string;
  readonly connectionId: string;
  /** The `profile_info` grant in force at the send. */
  readonly grantId: string;
  readonly changes: readonly AttemptChange[];
  readonly attemptedAt: string;
  /** Set when Google accepted the write: only our records are owed. */
  readonly confirmedAt?: string | null;
}

export interface ProfileWriteAttemptStore {
  /** "held": an earlier write to this location is not settled. "no_table": 0091 is not applied. */
  check(tenantSlug: string, locationId: string): Promise<"free" | "held" | "no_table">;
  /** When the open write to this location was sent and accepted, for the owner's screen. Null with none, or with no table. */
  read(tenantSlug: string, locationId: string): Promise<Pick<ProfileWriteAttempt, "attemptedAt" | "confirmedAt"> | null>;
  /** False, and nothing recorded, when the location already holds one. */
  open(attempt: ProfileWriteAttempt): Promise<boolean>;
  confirm(tenantSlug: string, attemptId: string, at: string): Promise<void>;
  close(tenantSlug: string, attemptId: string): Promise<void>;
  /** Every open attempt, of every tenant. */
  all(): Promise<ProfileWriteAttempt[]>;
  /** False when 0091 is not applied, where `all` answers empty. */
  tableExists(): Promise<boolean>;
}

export function memoryProfileWriteAttemptStore(): ProfileWriteAttemptStore {
  const open = new Map<string, ProfileWriteAttempt>();
  const key = (slug: string, locationId: string) => `${slug}\u0000${locationId}`;
  const find = (slug: string, attemptId: string) => [...open].find(([, a]) => a.tenantSlug === slug && a.attemptId === attemptId);
  return {
    async check(slug, locationId) {
      return open.has(key(slug, locationId)) ? "held" : "free";
    },
    async read(slug, locationId) {
      const found = open.get(key(slug, locationId));
      return found ? { attemptedAt: found.attemptedAt, confirmedAt: found.confirmedAt ?? null } : null;
    },
    async open(attempt) {
      const k = key(attempt.tenantSlug, attempt.locationId);
      if (open.has(k)) return false;
      open.set(k, attempt);
      return true;
    },
    async confirm(slug, attemptId, at) {
      const found = find(slug, attemptId);
      if (found) open.set(found[0], { ...found[1], confirmedAt: at });
    },
    async close(slug, attemptId) {
      const found = find(slug, attemptId);
      if (found) open.delete(found[0]);
    },
    async all() {
      return [...open.values()];
    },
    async tableExists() {
      return true;
    },
  };
}

export const PROFILE_WRITE_ATTEMPTS_TABLE = "profile_write_attempts";

const COLS = "attempt_id, location_id, connection_id, consent_grant_id, changes, attempted_at, confirmed_at, tenants!inner(slug)";
const stamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const Slug = z.object({ slug: z.string() });
const RawAttempt = z.object({
  attempt_id: z.string(),
  location_id: z.string(),
  connection_id: z.string(),
  consent_grant_id: z.string(),
  changes: z.array(z.object({ field: z.enum(["phone", "hours", "websiteUri"]), label: z.string(), after: z.string() })),
  attempted_at: stamp,
  confirmed_at: stamp.nullable(),
  tenants: z.union([Slug, z.array(Slug).min(1)]),
});

/** Postgres says 42P01, PostgREST PGRST205, when 0091 is not applied. */
const tableMissing = (error: unknown) => error instanceof DbError && (error.code === "42P01" || error.code === "PGRST205");

/**
 * PostgREST 12 answers an embedded read of a missing table with PGRST200 (no
 * relationship), which a broken relationship also gets. Only a plain read can
 * tell them apart.
 */
const noRelationship = (error: unknown) => error instanceof DbError && error.code === "PGRST200";

export function postgresProfileWriteAttemptStore(h: PgHelpers): ProfileWriteAttemptStore {
  const { client, run, exec, rows, pageAll, tenantIdFor } = h;
  const Id = z.object({ attempt_id: z.string() });
  async function tableExists(): Promise<boolean> {
    const op = "profileWriteAttempts.tableExists";
    try {
      await run(op, () => rows(op, Id, client.from(PROFILE_WRITE_ATTEMPTS_TABLE).select("attempt_id").limit(1)));
      return true;
    } catch (error) {
      if (tableMissing(error)) return false;
      throw error;
    }
  }
  return {
    async check(slug, locationId) {
      const op = "profileWriteAttempts.check";
      try {
        return await run(op, async () => {
          const tenantId = await tenantIdFor(op, slug);
          const found = await rows(op, Id, client.from(PROFILE_WRITE_ATTEMPTS_TABLE).select("attempt_id").eq("tenant_id", tenantId).eq("location_id", locationId));
          return found.length > 0 ? "held" : "free";
        });
      } catch (error) {
        if (tableMissing(error)) return "no_table";
        throw error;
      }
    },
    async read(slug, locationId) {
      const op = "profileWriteAttempts.read";
      const Times = z.object({ attempted_at: stamp, confirmed_at: stamp.nullable() });
      try {
        return await run(op, async () => {
          const tenantId = await tenantIdFor(op, slug);
          const [found] = await rows(op, Times, client.from(PROFILE_WRITE_ATTEMPTS_TABLE).select("attempted_at, confirmed_at").eq("tenant_id", tenantId).eq("location_id", locationId));
          return found ? { attemptedAt: new Date(found.attempted_at).toISOString(), confirmedAt: found.confirmed_at === null ? null : new Date(found.confirmed_at).toISOString() } : null;
        });
      } catch (error) {
        if (tableMissing(error)) return null;
        throw error;
      }
    },
    open: (a) =>
      run("profileWriteAttempts.open", async () => {
        const op = "profileWriteAttempts.open";
        const tenantId = await tenantIdFor(op, a.tenantSlug);
        const row = {
          attempt_id: a.attemptId,
          tenant_id: tenantId,
          location_id: a.locationId,
          connection_id: a.connectionId,
          consent_grant_id: a.grantId,
          changes: a.changes.map(({ field, label, after }) => ({ field, label, after })),
          attempted_at: a.attemptedAt,
        };
        const query = client.from(PROFILE_WRITE_ATTEMPTS_TABLE).upsert(row, { onConflict: "tenant_id,location_id", ignoreDuplicates: true }).select("attempt_id");
        return (await rows(op, Id, query)).length > 0;
      }),
    confirm: (slug, attemptId, at) =>
      run("profileWriteAttempts.confirm", async () => {
        const op = "profileWriteAttempts.confirm";
        const tenantId = await tenantIdFor(op, slug);
        await exec(op, client.from(PROFILE_WRITE_ATTEMPTS_TABLE).update({ confirmed_at: at }).eq("tenant_id", tenantId).eq("attempt_id", attemptId));
      }),
    close: (slug, attemptId) =>
      run("profileWriteAttempts.close", async () => {
        const op = "profileWriteAttempts.close";
        const tenantId = await tenantIdFor(op, slug);
        await exec(op, client.from(PROFILE_WRITE_ATTEMPTS_TABLE).delete().eq("tenant_id", tenantId).eq("attempt_id", attemptId));
      }),
    tableExists,
    async all() {
      const op = "profileWriteAttempts.all";
      try {
        const raws = await run(op, () => pageAll(op, RawAttempt, (from, to) => client.from(PROFILE_WRITE_ATTEMPTS_TABLE).select(COLS).order("attempt_id", { ascending: true }).range(from, to)));
        return raws.map((r) => ({
          attemptId: r.attempt_id,
          tenantSlug: Array.isArray(r.tenants) ? r.tenants[0]!.slug : r.tenants.slug,
          locationId: r.location_id,
          connectionId: r.connection_id,
          grantId: r.consent_grant_id,
          changes: r.changes,
          attemptedAt: new Date(r.attempted_at).toISOString(),
          confirmedAt: r.confirmed_at === null ? null : new Date(r.confirmed_at).toISOString(),
        }));
      } catch (error) {
        // No table: no attempt can have been written.
        if (tableMissing(error) || (noRelationship(error) && !(await tableExists()))) return [];
        throw error;
      }
    },
  };
}

/** Outside postgres mode, one store per Business Profile store, so it lives as long as that does. */
const inMemory = new WeakMap<GbpStore, ProfileWriteAttemptStore>();

export function profileWriteAttemptsFor(store: GbpStore): ProfileWriteAttemptStore {
  if (selectDataBackend() === "postgres") {
    const helpers = pgHelpersOf(storeDb());
    if (helpers) return postgresProfileWriteAttemptStore(helpers);
    throw new Error("the profile write record cannot be set up");
  }
  let found = inMemory.get(store);
  if (!found) inMemory.set(store, (found = memoryProfileWriteAttemptStore()));
  return found;
}
