import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { DriftItemStore } from "./drift";
import { postgresDriftItemStore } from "./drift-store-postgres";

/** The app's drift item store, or null outside postgres mode. Apart from `drift-wiring.ts` so disconnect, turn-off and the purge need no Google adapter. */
export function appDriftItemStoreOrNull(): DriftItemStore | null {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresDriftItemStore(helpers) : null;
  } catch {
    return null;
  }
}
