import { LEAD_CAPTURE_LIVE } from "@/app/control/_components/launch-flags";

/**
 * The lead form's switch (ADR-0028 decision 2). THREE things, all needed:
 *   LEAD_CAPTURE_LIVE  the code constant in launch-flags.ts (LL2-S1,
 *                      compliance ll2): false in the tree, so the environment
 *                      alone can never turn lead capture on, and turning it
 *                      on is a reviewed commit, like FACT_CONFIRM_STEP_ENABLED.
 *                      The same constant gates the landing's lead lines.
 * and the two environment values, both default off:
 *   LEAD_FORM_ENABLED  exactly "true", or the form is inert everywhere;
 *   LEAD_FORM_SECRET   at least 32 characters: the key for the time-trap
 *                      HMAC and the visitor throttle key. Unset or short, the
 *                      switch is off whatever LEAD_FORM_ENABLED says.
 * Compliance ll1 Part 2: each of LF1 to LF10 is a condition before
 * LEAD_FORM_ENABLED is true on any deployment that can serve a real tenant.
 */

export const LEAD_FORM_ENABLED_ENV = "LEAD_FORM_ENABLED";
export const LEAD_FORM_SECRET_ENV = "LEAD_FORM_SECRET";
export const LEAD_FORM_SECRET_MIN_LENGTH = 32;

export type LeadEnv = Readonly<Record<string, string | undefined>>;

export type LeadFormConfig = { readonly enabled: true; readonly secret: string } | { readonly enabled: false };

export function leadFormConfig(env: LeadEnv = process.env, captureLive: boolean = LEAD_CAPTURE_LIVE): LeadFormConfig {
  if (!captureLive) return { enabled: false };
  if ((env[LEAD_FORM_ENABLED_ENV] ?? "").trim() !== "true") return { enabled: false };
  const secret = (env[LEAD_FORM_SECRET_ENV] ?? "").trim();
  if (secret.length < LEAD_FORM_SECRET_MIN_LENGTH) return { enabled: false };
  return { enabled: true, secret };
}
