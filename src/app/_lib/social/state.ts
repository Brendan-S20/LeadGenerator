/**
 * The OAuth `state` cookie for the Facebook connect (issue #179). The
 * connect action sets a random value here, scoped to the callback path and
 * httpOnly; the callback compares it to the `state` Facebook echoes back and
 * clears it. Constants live outside the "use server" module, which may
 * export only actions.
 */
export const SOCIAL_STATE_COOKIE = "cr_social_state";
export const SOCIAL_STATE_PATH = "/account/social";
export const SOCIAL_STATE_MAX_AGE_SECONDS = 10 * 60;
