import { CONTROL_DOMAIN, defaultOwnerAccountAddress } from "@/app/_lib/leads/delivery";
import { loadProspect } from "@/app/_lib/sites/store";
import { transactionalEmailFromEnv } from "@/lib/providers/email";
import { sendChangeNotice, type ChangeNoticeSendDeps } from "./change-notice-send";
import { appDriftInputsOf } from "./drift-wiring";
import type { ProfilePanelDeps } from "./profile-panel";
import { appGbpStore, liveManagerAdapters } from "./wiring";

function appChangeNoticeDeps(): ChangeNoticeSendDeps {
  return {
    sender: () => transactionalEmailFromEnv(),
    ownerAddress: (slug) => defaultOwnerAccountAddress(slug),
    businessName: async (slug) => (await loadProspect(slug))?.facts.displayName ?? null,
    accountUrl: () => `https://${CONTROL_DOMAIN}/account`,
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

/**
 * Production deps for the /account profile panel (issue #64, slice 64-A).
 * Building them reads nothing and calls nothing; the panel and the approve
 * action check `GBP_ENABLED` before using any of them. Only facts the owner
 * confirmed for the live site reach the planner (`driftInputsOf`).
 */
export function appProfilePanelDeps(): ProfilePanelDeps {
  return {
    store: appGbpStore(),
    gbp: () => liveManagerAdapters().gbp,
    inputsOf: appDriftInputsOf,
    notify: (written) => sendChangeNotice(written, appChangeNoticeDeps()),
  };
}
