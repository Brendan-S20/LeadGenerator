import { createHash } from "node:crypto";
import { DbError } from "@/lib/providers/db/errors";
import type { SmsAccountStep, SmsStore } from "@/lib/providers/db/sms";
import { TelephonyError } from "@/lib/providers/telephony";

/**
 * Issue #12: makes one thing at the provider once. In order: use what we
 * recorded; else adopt what the provider already holds under the idempotency
 * key (a create whose save failed); else claim the next attempt, look again,
 * and only then create. The claim is a `*_requested` step, unique per tenant,
 * step and attempt (0082), so of two runs at once only one creates.
 *
 * A create the provider definitely refused frees the claim. One that may have
 * gone through (a timeout, a 5xx, a crash) holds it for CLAIM_LEASE_MS, so a
 * rerun does not create while the first request could still land.
 */
export const CLAIM_LEASE_MS = 10 * 60 * 1000;

/** The longest a provider's friendly name may be. */
const KEY_MAX = 64;

/** The idempotency key every thing made for one tenant carries at the provider. */
export function provisionKey(slug: string): string {
  const key = `cr-${slug}`;
  if (key.length <= KEY_MAX) return key;
  return `${key.slice(0, KEY_MAX - 17)}-${createHash("sha256").update(slug).digest("hex").slice(0, 16)}`;
}

/** Another run holds the claim. Nothing was created; run again later. */
export class ProvisionBusy extends Error {}

/** Errors that mean the provider made nothing. */
const MADE_NOTHING: ReadonlySet<string> = new Set(["disabled", "no_credentials", "invalid_request", "refused"]);

export interface Provision<T> {
  readonly sms: Pick<SmsStore, "steps" | "logStep">;
  readonly slug: string;
  readonly now: Date;
  readonly requested: Extract<SmsAccountStep, `${string}_requested`>;
  readonly done: SmsAccountStep;
  /** What the provider already holds under the key, or null. */
  readonly find: () => Promise<T | null>;
  readonly create: () => Promise<T>;
  readonly id: (made: T) => string;
  /** Read the provider even when the step is recorded, because the caller needs more than the id. */
  readonly refetch?: boolean;
}

export async function provision<T>(p: Provision<T>): Promise<{ readonly target: string; readonly at: Date; readonly made: T | null }> {
  const { sms, slug, now } = p;
  const existing = async () => {
    const done = (await sms.steps(slug)).filter((s) => s.step === p.done).at(-1);
    if (done && !p.refetch) return { target: done.target, at: new Date(done.at), made: null };
    const made = await p.find();
    // Recorded as made but not there now: stop. Never make a second one.
    if (made === null) {
      if (done) throw new Error("recorded at our end, missing at the provider");
      return null;
    }
    if (done) return { target: done.target, at: new Date(done.at), made };
    await sms.logStep(slug, { step: p.done, target: p.id(made), at: now });
    return { target: p.id(made), at: now, made };
  };

  const before = await existing();
  if (before) return before;

  const steps = await sms.steps(slug);
  const attempts = steps.filter((s) => s.step === p.requested);
  const n = attempts.length;
  const last = attempts.find((s) => s.target === `attempt-${n}`);
  const freed = steps.some((s) => s.step === "request_refused" && s.target === `${p.requested}:${n}`);
  if (last && !freed && now.getTime() - Date.parse(last.at) < CLAIM_LEASE_MS) throw new ProvisionBusy();
  try {
    await sms.logStep(slug, { step: p.requested, target: `attempt-${n + 1}`, at: now });
  } catch (error) {
    if (error instanceof DbError && error.kind === "conflict") throw new ProvisionBusy();
    throw error;
  }
  // The run we followed may have finished between the first look and the claim.
  const after = await existing();
  if (after) return after;

  let made: T;
  try {
    made = await p.create();
  } catch (error) {
    if (error instanceof TelephonyError && MADE_NOTHING.has(error.kind)) {
      await sms.logStep(slug, { step: "request_refused", target: `${p.requested}:${n + 1}`, at: now });
    }
    throw error;
  }
  await sms.logStep(slug, { step: p.done, target: p.id(made), at: now });
  return { target: p.id(made), at: now, made };
}
