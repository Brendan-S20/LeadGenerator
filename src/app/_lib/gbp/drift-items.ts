import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { DriftItemStore } from "./drift";
import { postgresDriftItemStore } from "./drift-store-postgres";

/**
 * The app's drift item store, null only outside postgres mode. Throws when it
 * cannot be set up, so the purge reports that instead of skipping. Apart from
 * `drift-wiring.ts` so disconnect, turn-off and the purge need no Google adapter.
 */
export function appDriftItemStore(): DriftItemStore | null {
  if (selectDataBackend() !== "postgres") return null;
  const helpers = pgHelpersOf(storeDb());
  if (!helpers) throw new Error("the drift item store cannot be set up");
  return postgresDriftItemStore(helpers);
}

/** The same, and null on a setup error, for callers that must go on without it. */
export function appDriftItemStoreOrNull(): DriftItemStore | null {
  try {
    return appDriftItemStore();
  } catch {
    return null;
  }
}
