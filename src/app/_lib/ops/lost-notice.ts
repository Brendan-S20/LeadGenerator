import { createHmac } from "node:crypto";
import { digestEquals, OPS_SESSION_SIGNING_SECRET_ENV, OPS_SESSION_SIGNING_SECRET_MIN_LENGTH, type OpsEnv } from "./gate";

/**
 * Issue #809: proof that a pause or cancel made from the console lost both its
 * notice and the ops_audit row saying so. Only the handler that saw both fail
 * mints one, into its own redirect, so a changed date, an act that was recorded
 * or a change the owner made never has one. It holds the act's own choices and
 * time, signed with the console's secret. No address, link or token is in it.
 */
export interface LostNotice {
  readonly kind: "pause" | "cancel";
  readonly slug: string;
  readonly reason: string;
  readonly timing: "immediately" | "at_period_end" | null;
  readonly resumesAt: string | null;
  /** When the act landed, ISO: the date the notice states. */
  readonly at: string;
}

const LABEL = "nl-ops-lost-notice/v1/";
const MAX_LENGTH = 1024;
/** A retry is for now. After this the plan may have been resumed and changed again elsewhere. */
export const LOST_NOTICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function sign(payload: string, env: OpsEnv): string | null {
  const secret = (env[OPS_SESSION_SIGNING_SECRET_ENV] ?? "").trim();
  if (secret.length < OPS_SESSION_SIGNING_SECRET_MIN_LENGTH) return null;
  return createHmac("sha256", secret).update(`${LABEL}${payload}`).digest("base64url");
}

/** The signed proof, or null when the console has no signing secret. */
export function signLostNotice(lost: LostNotice, env: OpsEnv = process.env): string | null {
  const payload = Buffer.from(JSON.stringify(lost)).toString("base64url");
  const mac = sign(payload, env);
  return mac === null ? null : `${payload}.${mac}`;
}

/** The proof's facts when the signature holds and it is recent, else null. Never throws. */
export function readLostNotice(value: unknown, now: Date, env: OpsEnv = process.env): LostNotice | null {
  if (typeof value !== "string" || value.length > MAX_LENGTH) return null;
  const [payload, mac, ...rest] = value.split(".");
  if (!payload || !mac || rest.length > 0) return null;
  const expected = sign(payload, env);
  if (expected === null || !digestEquals(expected, mac)) return null;
  try {
    const lost = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LostNotice;
    const age = now.getTime() - Date.parse(lost.at);
    return age >= 0 && age <= LOST_NOTICE_MAX_AGE_MS ? lost : null;
  } catch {
    return null;
  }
}
