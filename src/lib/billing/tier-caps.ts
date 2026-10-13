export type TierId = "foundation" | "growth" | "command";

export const DEFAULT_TIER_ID: TierId = "foundation";

export interface TierPageCaps {
  readonly servicePages: number;
  readonly townPages: number;
}

const TIER_IDS: readonly TierId[] = ["foundation", "growth", "command"];

export const TIER_PAGE_CAPS: Readonly<Record<TierId, TierPageCaps>> = Object.freeze({
  foundation: Object.freeze({ servicePages: 5, townPages: 3 }),
  growth: Object.freeze({ servicePages: 10, townPages: 8 }),
  command: Object.freeze({ servicePages: 15, townPages: 15 }),
});

export function isTierId(value: string): value is TierId {
  return TIER_IDS.includes(value as TierId);
}

/** Unknown stored or request tier values get the open Foundation entitlement. */
export function tierIdOrDefault(value: string | null | undefined): TierId {
  return value && isTierId(value) ? value : DEFAULT_TIER_ID;
}

/** Page caps for a tenant tier. Unknown tiers default to Foundation. */
export function pageCapsForTier(value: string | null | undefined): TierPageCaps {
  return TIER_PAGE_CAPS[tierIdOrDefault(value)];
}
