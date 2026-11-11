import type { CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";

/**
 * The artwork store for this process (issue #178). Null until migration 0061
 * is approved and applied: `postgresCustomOrderFileStore` is written and waits
 * on that, the same posture as the catalog (ADR-0053) and Connect (ADR-0051).
 * Files mode has no lead store at all (`src/app/_lib/leads/store.ts`), so it
 * needs no artwork store either. With no store, the custom order endpoint
 * refuses before it reads the body, and the owner's list shows no files.
 *
 *   JOIN POINT (OPEN): once 0061 is applied, return
 *   `postgresCustomOrderFileStore()` here in postgres mode.
 */

let override: CustomOrderFileStore | null | undefined;

export function appCustomOrderFileStore(): CustomOrderFileStore | null {
  if (override !== undefined) return override;
  return null;
}

/** Test hook. `undefined` restores the real store; null stands for "no store wired". */
export function setCustomOrderFileStoreForTests(store: CustomOrderFileStore | null | undefined): void {
  override = store;
}
