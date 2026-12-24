import { loadSubscription } from "@/app/_lib/billing/store";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { postgresDriftItemStore } from "./drift-store-postgres";
import type { OwnerControlsDeps } from "./owner-controls";
import { appGbpStore } from "./wiring";

/**
 * Production deps for `ownerControlsView`. Needs no Google credential, so the
 * off switches draw without one. Building them reads nothing.
 */
export function appOwnerControlsDeps(): OwnerControlsDeps {
  return {
    store: appGbpStore(),
    items: () => {
      try {
        if (selectDataBackend() !== "postgres") return null;
        const helpers = pgHelpersOf(storeDb());
        return helpers ? postgresDriftItemStore(helpers) : null;
      } catch {
        return null;
      }
    },
    planOf: (slug) => loadSubscription(slug),
  };
}
