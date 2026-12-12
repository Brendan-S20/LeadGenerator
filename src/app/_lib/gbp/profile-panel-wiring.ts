import { appDriftInputsOf } from "./drift-wiring";
import type { ProfilePanelDeps } from "./profile-panel";
import { appGbpStore, liveManagerAdapters } from "./wiring";

/**
 * Production deps for the /account profile panel (issue #64, slice 64-A).
 * Building them reads nothing and calls nothing; the panel and the approve
 * action check `GBP_ENABLED` before using any of them. Only facts the owner
 * confirmed for the live site reach the planner (`driftInputsOf`).
 */
export function appProfilePanelDeps(): ProfilePanelDeps {
  return { store: appGbpStore(), gbp: () => liveManagerAdapters().gbp, inputsOf: appDriftInputsOf };
}
