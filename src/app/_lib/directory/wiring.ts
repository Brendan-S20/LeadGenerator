import { selectDataBackend } from "@/app/_lib/data-backend";
import { memoryDirectory, type DirectoryStore } from "@/lib/providers/db/directory";
import { postgresDirectory } from "@/lib/providers/db/directory-postgres";

/**
 * Issue #125: the directory store for this process. Postgres mode reads 0045
 * through the service role. Files mode gets an empty in-memory store: no
 * tenant is ever public in files mode, so it would list nobody anyway.
 */

let shared: DirectoryStore | null = null;
let override: DirectoryStore | null = null;

export function directoryStore(): DirectoryStore {
  if (override) return override;
  if (!shared) shared = selectDataBackend() === "postgres" ? postgresDirectory() : memoryDirectory();
  return shared;
}

/** Test hook. Null restores the real store. */
export function setDirectoryStoreForTests(store: DirectoryStore | null): void {
  override = store;
}
