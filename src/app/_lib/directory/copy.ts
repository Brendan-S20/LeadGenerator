import { DIRECTORY_BRAND } from "./brand";

/**
 * Issue #125: the directory's fixed words. Plain, no superlatives, no claims
 * about any listed business, and nothing that names or implies a tie to any
 * other directory or review site.
 */

export const SEARCH_HEADING = `Find a local pro`;
export const SEARCH_LEAD = `Search by trade and by city or ZIP code.`;
export const SEARCH_TRADE_LABEL = "Trade";
export const SEARCH_TRADE_ANY = "Any trade";
export const SEARCH_PLACE_LABEL = "City or ZIP code";
export const SEARCH_BUTTON = "Search";
export const NO_RESULTS = "No listed businesses match yet. Try another city or trade.";
export const BROWSE_TRADES_HEADING = "Browse by trade";
export const CITIES_HEADING = "Cities";

export const PROFILE_SITE_LINK = "Visit their website";
export const PROFILE_CALL = "Call";
export const PROFILE_SERVICES = "Services";
export const PROFILE_AREA = "Areas served";
export const PROFILE_HOURS = "Hours";
export const PROFILE_LICENSES = "Licenses";
export const PROFILE_SINCE = (year: number) => `In business since ${year}.`;
export const PROFILE_FACTS_NOTE = "The business confirmed the details on this page.";

export function resultsHeading(tradeLabel: string | null, place: string | null): string {
  const what = tradeLabel ?? "Local pros";
  return place ? `${what} in ${place}` : what;
}

/** /account: the owner's opt-in section. */
export const OWNER_HEADING = DIRECTORY_BRAND;
export const OWNER_INTRO =
  "List your business in our directory of CustomerReady customers. Your listing shows the facts you confirmed and links to your site. It is included in your plan.";
export const OWNER_TRADE_LABEL = "Your trade";
export const OWNER_AGREE_LABEL = "I agree to the statement above.";
export const OWNER_JOIN_BUTTON = "List my business";
export const OWNER_SAVE_TRADE_BUTTON = "Save trade";
export const OWNER_WITHDRAW_BUTTON = "Remove my listing";
export const OWNER_WITHDRAW_NOTE = "Removing your listing takes your profile down right away. You can list again later.";
export const OWNER_LISTED_LINE = "Your business is listed.";
export const OWNER_WAITING_LINE: Record<string, string> = {
  plan_not_active: "You opted in. Your listing shows while your plan is active.",
  not_public: "You opted in. Your listing shows once your site is published.",
  no_facts: "You opted in. Your listing shows once you confirm your business facts.",
  unknown_trade: "Choose your trade so your listing can show.",
};
export const OWNER_WITHDRAWN_LINE = "Your listing is removed.";

/** The exact statement the owner agrees to, stored with the opt-in. */
export function optInStatement(businessName: string): string {
  return `I agree to list ${businessName} in the ${DIRECTORY_BRAND}, showing the business facts I confirmed and a link to my site. I can remove the listing at any time.`;
}

export const OWNER_MESSAGES: Record<string, string> = {
  listed: "Saved. Thank you.",
  trade: "Trade saved.",
  withdrawn: "Your listing is removed.",
  agree: "Check the box to agree before listing.",
  trade_invalid: "Choose a trade from the list.",
  off: "The directory is not open yet.",
  failed: "That did not save. Try again in a minute.",
};
