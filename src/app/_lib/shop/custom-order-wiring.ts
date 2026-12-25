import { selectDataBackend } from "@/app/_lib/data-backend";
import type { CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import { postgresCustomOrderFileStore } from "@/lib/providers/db/custom-order-files-postgres";
import { shopEnabled } from "./flag";

/**
 * The artwork store for this process (issue #178). In postgres mode it exists
 * only while SHOP_ENABLED is on (table: migration 0063); otherwise null, and
 * nothing reads or writes it. Files mode has no lead store at all
 * (`src/app/_lib/leads/store.ts`), so it needs no artwork store either. With
 * no store, the custom order endpoint refuses before it reads the body, and
 * the owner's list shows no files. Intake also needs its own approval
 * (`CUSTOM_ORDER_INTAKE_APPROVED`).
 */

let database: CustomOrderFileStore | undefined;
let override: CustomOrderFileStore | null | undefined;

export function appCustomOrderFileStore(): CustomOrderFileStore | null {
  if (override !== undefined) return override;
  if (selectDataBackend() !== "postgres" || !shopEnabled()) return null;
  return (database ??= postgresCustomOrderFileStore());
}

/** Test hook. `undefined` restores the real store; null stands for "no store wired". */
export function setCustomOrderFileStoreForTests(store: CustomOrderFileStore | null | undefined): void {
  override = store;
}
