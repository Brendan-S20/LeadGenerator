import { createHmac, timingSafeEqual } from "node:crypto";
import { LEAD_TOKEN_SHAPE } from "./contract";

/**
 * The time trap (ADR-0028 decision 3): a per-response HMAC over the slug and
 * the issue time, under LEAD_FORM_SECRET. A post is accepted from 3 seconds
 * to 24 hours after the page was served. Too fast is a bot; a forged or
 * foreign token is a bot; a token from the future (beyond a minute's clock
 * skew) is forged. Expired is reported apart, because a real visitor with an
 * old tab is the likely sender and is told so honestly (`handler.ts`).
 */

export const LEAD_TOKEN_MIN_AGE_MS = 3_000;
export const LEAD_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;

export type LeadTokenVerdict = "ok" | "forged" | "too_fast" | "expired";

function sign(slug: string, issuedAtMs: number, secret: string): string {
  return createHmac("sha256", secret).update(`nl-lead-token/v1/${slug}/${issuedAtMs}`).digest("base64url");
}

export function issueLeadToken(slug: string, secret: string, now: Date): string {
  const ms = now.getTime();
  return `${ms}.${sign(slug, ms, secret)}`;
}

export function checkLeadToken(token: unknown, slug: string, secret: string, now: Date): LeadTokenVerdict {
  if (typeof token !== "string" || !LEAD_TOKEN_SHAPE.test(token)) return "forged";
  const [msText, sig] = token.split(".") as [string, string];
  const issuedAtMs = Number(msText);
  const expected = Buffer.from(sign(slug, issuedAtMs, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "forged";
  const age = now.getTime() - issuedAtMs;
  if (age < -CLOCK_SKEW_MS) return "forged";
  if (age < LEAD_TOKEN_MIN_AGE_MS) return "too_fast";
  if (age > LEAD_TOKEN_MAX_AGE_MS) return "expired";
  return "ok";
}
