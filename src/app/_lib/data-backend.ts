import { providers } from "@/lib/providers";
import { sharedPostgresDb, type Db } from "@/lib/providers/db";

/**
 * Which backing every store module uses. ADR-0017 decisions 1 to 3, sprint
 * 2026-09-23-l.
 *
 * One variable, `DATA_BACKEND`, for every store: `files` (the Phase 1
 * directories under `data/`, the default outside a deployment, keyless dev and
 * tests) or `postgres` (the Supabase tables behind `providers/db`). There is no
 * per-store override on purpose. The suppression backfill check gates the one
 * flip for all stores, and a half-flipped app (sessions in Postgres,
 * subscriptions on a disk another instance cannot see) is a state nobody
 * verified.
 *
 * Each store module calls `selectDataBackend()` once, at module load, and
 * keeps the answer. Never per call site: a caller does not know or care which
 * backing it is talking to.
 *
 * The files backend refuses to load when `VERCEL` is set. On Vercel the
 * filesystem is per instance and read only outside `/tmp`, so the files
 * backend there reads an empty tree, and an empty suppression tree answers
 * "not suppressed" for every address on the list (INV-25). An unset
 * `DATA_BACKEND` on Vercel is therefore an error, not a default.
 */

export type DataBackend = "files" | "postgres";

export const DATA_BACKENDS: readonly DataBackend[] = ["files", "postgres"];

export class DataBackendConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataBackendConfigError";
  }
}

export function selectDataBackend(env: Readonly<Record<string, string | undefined>> = process.env): DataBackend {
  const raw = env.DATA_BACKEND?.trim() ?? "";
  let backend: DataBackend;
  if (raw === "" || raw === "files") backend = "files";
  else if (raw === "postgres") backend = "postgres";
  else {
    throw new DataBackendConfigError(
      `DATA_BACKEND must be "files" or "postgres", got "${raw}". Refusing to guess which store is the truth.`,
    );
  }

  if (backend === "files" && isSet(env.VERCEL)) {
    throw new DataBackendConfigError(
      "DATA_BACKEND is files (or unset) on Vercel. The files backend reads an empty, per-instance tree there, " +
        "and an empty suppression tree answers not-suppressed for everyone (INV-25, ADR-0017 decision 2). " +
        "Set DATA_BACKEND=postgres in the Vercel environment.",
    );
  }
  return backend;
}

function isSet(value: string | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

// ------------------------------------------------------------ the database

let installed: Db | null = null;

/**
 * The `Db` every postgres-mode store talks to, in order: one a test installed;
 * the composition root's `providers().db` when a bootstrap registered one
 * (ADR-0005); else the provider's one supabase-js adapter per process
 * (`sharedPostgresDb`, service-role key, server only). Resolved on each call,
 * never at module load, so a build or a files-mode process never needs the key.
 */
export function storeDb(): Db {
  if (installed) return installed;
  return registeredDb() ?? sharedPostgresDb();
}

function registeredDb(): Db | undefined {
  try {
    return providers().db;
  } catch {
    // No registry yet: nothing registered a db, so the shared adapter serves.
    return undefined;
  }
}

/**
 * Test hook: install a specific `Db` (a fresh `fakeDb()` per test, or the
 * scratch-Postgres adapter), or `null` to go back to the provider's. Never
 * called from app code.
 */
export function setStoreDbForTests(db: Db | null): void {
  installed = db;
}
