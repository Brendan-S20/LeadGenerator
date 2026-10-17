import { PRIVACY_PAGE_APPROVED } from "@/app/control/_components/launch-flags";
import { START_FORM_LIVE, startFormServes } from "./flag";
import { currentIntakeBackend, INTAKE_POSTGRES_WIRED } from "./store";

/**
 * The one gate the /start page and its action both check, with this
 * process's real state. The action checks it again because a server action
 * takes a POST whether or not the page served.
 */
export function startFormServesNow(): boolean {
  return startFormServes({
    live: START_FORM_LIVE,
    backend: currentIntakeBackend(),
    postgresWired: INTAKE_POSTGRES_WIRED,
    privacyLive: PRIVACY_PAGE_APPROVED,
  });
}
