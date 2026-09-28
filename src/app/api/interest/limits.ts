/**
 * The interest route's abuse limits (security review 2026-09-28, L1). Kept out
 * of `route.ts` because a Route Handler file may export only its handlers and
 * a fixed list of config fields.
 */
export const INTEREST_MAX_BODY_BYTES = 4096;
export const INTEREST_FIELD_MAX = { businessName: 200, email: 254, city: 120 } as const;
export const INTEREST_PER_CLIENT_PER_HOUR = 10;
export const INTEREST_PER_EMAIL_PER_HOUR = 3;
