import { PRIVACY_PAGE_APPROVED } from "@/app/control/_components/launch-flags";

/** The home form may store an email only while the privacy page is live. */
export function canStoreInterestEmail(privacyPageLive: boolean = PRIVACY_PAGE_APPROVED): boolean {
  return privacyPageLive;
}
