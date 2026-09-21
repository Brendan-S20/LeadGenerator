/**
 * Fake Places adapter. Deterministic, plausible Metro Detroit trade
 * businesses, so `npm test` and local development pass with no API key,
 * mirroring `fakeModelProvider` in `../models/fake`.
 *
 * Every suggestion is minted with `origin: "fake"`, so `createSuggestion` sets
 * `requiredMark: null` and a sample-data notice rather than the Google Maps
 * attribution mark: this is never real Places data and must never be shown as
 * though it were. INV-21.
 *
 * The business list below is invented for this adapter, not read from a file
 * or from any Places response, so there is nothing here for the Maps content
 * scan (`src/lib/compliance/maps-content-scan.ts`) to catch and nothing it
 * needs to catch: it is ours from the start.
 */

import { createSuggestion, type PlaceBusinessStatus, type PlaceSuggestion } from "./suggestion";
import { assertPlaceId, assertQuery } from "./validate";
import { PlacesError } from "./errors";
import type { PlacesProvider } from "../types";

interface FakeBusiness {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  nationalPhoneNumber: string;
  websiteUri: string | null;
  businessStatus: PlaceBusinessStatus;
  types: readonly string[];
}

/**
 * Ten plausible Metro Detroit trade businesses covering the packs in
 * `docs/07-industry-packs.md`. Ordering is fixed so `searchByName` results
 * are stable across runs, which is what "deterministic" means for a fake.
 */
const BUSINESSES: readonly FakeBusiness[] = [
  {
    placeId: "fake_place_woodward_plumbing",
    displayName: "Woodward Plumbing & Drain",
    formattedAddress: "411 S Main St, Royal Oak, MI 48067",
    nationalPhoneNumber: "(248) 555-0142",
    websiteUri: "https://woodwardplumbinganddrain.example",
    businessStatus: "OPERATIONAL",
    types: ["plumber", "point_of_interest"],
  },
  {
    placeId: "fake_place_eight_mile_roofing",
    displayName: "Eight Mile Roofing Co.",
    formattedAddress: "22140 W Eight Mile Rd, Ferndale, MI 48220",
    nationalPhoneNumber: "(248) 555-0198",
    websiteUri: "https://eightmileroofing.example",
    businessStatus: "OPERATIONAL",
    types: ["roofing_contractor", "general_contractor"],
  },
  {
    placeId: "fake_place_motor_city_electric_works",
    displayName: "Motor City Electric Works",
    formattedAddress: "8900 Mound Rd, Warren, MI 48091",
    nationalPhoneNumber: "(586) 555-0117",
    websiteUri: "https://motorcityelectricworks.example",
    businessStatus: "OPERATIONAL",
    types: ["electrician", "point_of_interest"],
  },
  {
    placeId: "fake_place_rouge_valley_hvac",
    displayName: "Rouge Valley Heating & Cooling",
    formattedAddress: "5512 Schaefer Rd, Dearborn, MI 48126",
    nationalPhoneNumber: "(313) 555-0163",
    websiteUri: "https://rougevalleyhvac.example",
    businessStatus: "OPERATIONAL",
    types: ["hvac_contractor", "general_contractor"],
  },
  {
    placeId: "fake_place_troy_overhead_door",
    displayName: "Troy Overhead Door",
    formattedAddress: "1780 E Maple Rd, Troy, MI 48083",
    nationalPhoneNumber: "(248) 555-0176",
    websiteUri: null,
    businessStatus: "OPERATIONAL",
    types: ["general_contractor", "point_of_interest"],
  },
  {
    placeId: "fake_place_sterling_heights_fence_deck",
    displayName: "Sterling Heights Fence & Deck",
    formattedAddress: "37800 Van Dyke Ave, Sterling Heights, MI 48312",
    nationalPhoneNumber: "(586) 555-0129",
    websiteUri: "https://sterlingheightsfenceanddeck.example",
    businessStatus: "OPERATIONAL",
    types: ["general_contractor", "point_of_interest"],
  },
  {
    placeId: "fake_place_downriver_drain_doctors",
    displayName: "Downriver Drain Doctors",
    formattedAddress: "15220 Fort St, Southgate, MI 48195",
    nationalPhoneNumber: "(734) 555-0154",
    websiteUri: "https://downriverdraindoctors.example",
    businessStatus: "OPERATIONAL",
    types: ["plumber"],
  },
  {
    placeId: "fake_place_livonia_locksmith",
    displayName: "Livonia Locksmith & Security",
    formattedAddress: "33200 Plymouth Rd, Livonia, MI 48150",
    nationalPhoneNumber: "(734) 555-0182",
    websiteUri: "https://livonialocksmith.example",
    businessStatus: "OPERATIONAL",
    types: ["locksmith", "point_of_interest"],
  },
  {
    placeId: "fake_place_southfield_pest_control",
    displayName: "Southfield Pest Control",
    formattedAddress: "26000 American Dr, Southfield, MI 48034",
    nationalPhoneNumber: "(248) 555-0135",
    websiteUri: "https://southfieldpestcontrol.example",
    businessStatus: "OPERATIONAL",
    types: ["pest_control_service"],
  },
  {
    // A closed listing, so disambiguation by businessStatus has something to
    // disambiguate against, and so the fake proves a suggestion can render
    // "closed" honestly rather than only ever the happy path.
    placeId: "fake_place_hazel_park_handyman",
    displayName: "Hazel Park Handyman",
    formattedAddress: "1200 E Nine Mile Rd, Hazel Park, MI 48030",
    nationalPhoneNumber: "(248) 555-0111",
    websiteUri: null,
    businessStatus: "CLOSED_PERMANENTLY",
    types: ["general_contractor"],
  },
];

const BY_ID: ReadonlyMap<string, FakeBusiness> = new Map(BUSINESSES.map((b) => [b.placeId, b]));

function toSuggestion(business: FakeBusiness): PlaceSuggestion {
  return createSuggestion({
    placeId: business.placeId,
    origin: "fake",
    displayName: business.displayName,
    formattedAddress: business.formattedAddress,
    nationalPhoneNumber: business.nationalPhoneNumber,
    websiteUri: business.websiteUri,
    businessStatus: business.businessStatus,
    types: business.types,
    providerCredits: [],
  });
}

function matches(business: FakeBusiness, needle: string): boolean {
  const haystack =
    `${business.displayName} ${business.formattedAddress} ${business.types.join(" ")}`.toLowerCase();
  return haystack.includes(needle);
}

export interface FakePlacesOptions {
  /** Extra businesses to search alongside the built-in list, for a test that needs a specific fixture. */
  extra?: readonly FakeBusiness[];
}

/**
 * A deterministic Places stand-in. No network call, no timing variance, no
 * randomness: the same query returns the same suggestions in the same order
 * every time, which is what makes it usable as a test fixture rather than
 * just a demo.
 */
export function fakePlacesProvider(options: FakePlacesOptions = {}): PlacesProvider {
  const byId = new Map(BY_ID);
  for (const business of options.extra ?? []) byId.set(business.placeId, business);
  const all = Array.from(byId.values());

  return {
    async searchByName(query: string): Promise<PlaceSuggestion[]> {
      const needle = assertQuery(query).toLowerCase();
      return all.filter((b) => matches(b, needle)).map(toSuggestion);
    },

    async getById(placeId: string): Promise<PlaceSuggestion> {
      const id = assertPlaceId(placeId);
      const business = byId.get(id);
      if (!business) {
        throw new PlacesError("not_found", `No fake Places business for id ${id}`, { placeId: id });
      }
      return toSuggestion(business);
    },
  };
}

export type { FakeBusiness };
