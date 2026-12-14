import type { ExtraLocationInterval } from "@/lib/locations";
import { LOCATIONS_LIVE } from "./flag";
import { extraLocationsFrom, locationsStore } from "./store";

/** The period close's extra locations (issue #12). While `LOCATIONS_LIVE` is false nobody has one, and nothing is read. */
export const periodExtraLocations = async (slug: string): Promise<ExtraLocationInterval[]> =>
  LOCATIONS_LIVE ? extraLocationsFrom(locationsStore())(slug) : [];
