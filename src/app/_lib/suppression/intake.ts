import { z } from "zod";
import { normalizeEmail } from "@/lib/providers/outbound";
import { SuppressedAddress, type AppendSuppressionInput, type SuppressionEvent } from "./schema";

/**
 * Bounce and complaint intake (issue #65, INV-25).
 *
 * Records a suppression with reason `hard_bounce` or `complaint` so the check
 * already inside the shared send path (`outbound/send.ts`, through the
 * suppression gate) stops all mail to that address, from every tenant. It uses
 * the existing `outbound_suppressions` table (0006): reason, source and
 * address all fit its CHECKs, so there is no migration.
 *
 * PROVIDER-AGNOSTIC. No vendor is chosen. A caller (a future webhook adapter,
 * an operator script) maps whatever its provider sends into `IntakeEvent` and
 * hands it here. Nothing in this module names, calls or pays a provider.
 *
 * ONLY HARD FAILURES. A soft bounce (full mailbox, a deferral) is not a reason
 * to stop mailing and is rejected as a bad event, not recorded.
 *
 * Append only, like the store it writes to. An address already suppressed for
 * any reason is not written again (`already`): the gate answers the same either
 * way and a retried batch must not grow the table. If the duplicate check
 * itself throws, the append goes ahead anyway (write-first, as the unsubscribe
 * route does): a received bounce is worth recording whether or not the read
 * path is healthy.
 *
 * Results are counts only. Nothing here logs or returns an address.
 */

export const INTAKE_MAX_EVENTS = 100;
/** An event dated further ahead than this is a bad clock or a bad actor, and is rejected. */
export const INTAKE_MAX_FUTURE_MS = 5 * 60 * 1000;

const Provider = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,31}$/, "provider must be a short label");

export const IntakeEvent = z
  .object({
    kind: z.enum(["hard_bounce", "complaint"]),
    email: z.string().max(320),
    occurredAt: z.string().datetime().optional(),
    /** A short label for where the report came from ("ses", "postmark"). Optional. */
    provider: Provider.optional(),
  })
  .strict();
export type IntakeEvent = z.infer<typeof IntakeEvent>;

export const IntakeBatch = z.object({ events: z.array(z.unknown()).min(1).max(INTAKE_MAX_EVENTS) }).strict();

export interface IntakeResult {
  readonly recorded: number;
  /** Already on the list, so not written again. */
  readonly already: number;
  /** Not a valid hard bounce or complaint, so not written. */
  readonly rejected: number;
  /** The write threw; the caller should retry the batch. */
  readonly failed: number;
}

export interface IntakeDeps {
  readonly append: (input: AppendSuppressionInput) => Promise<SuppressionEvent | unknown>;
  readonly isSuppressed: (email: string) => Promise<boolean>;
  readonly now: () => Date;
}

export async function recordDeliveryFailures(events: readonly unknown[], deps: IntakeDeps): Promise<IntakeResult> {
  let recorded = 0;
  let already = 0;
  let rejected = 0;
  let failed = 0;
  const seen = new Set<string>();
  for (const raw of events) {
    const parsed = IntakeEvent.safeParse(raw);
    const email = parsed.success ? normalizeEmail(parsed.data.email) : "";
    const valid = parsed.success && SuppressedAddress.safeParse(email).success;
    const at = valid && parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : null;
    if (!parsed.success || !valid || (at && at.getTime() > deps.now().getTime() + INTAKE_MAX_FUTURE_MS)) {
      rejected++;
      continue;
    }
    if (seen.has(email)) {
      already++;
      continue;
    }
    seen.add(email);
    let known = false;
    try {
      known = await deps.isSuppressed(email);
    } catch {
      known = false;
    }
    if (known) {
      already++;
      continue;
    }
    try {
      await deps.append({
        email,
        reason: parsed.data.kind,
        source: parsed.data.provider ? `${parsed.data.kind}:${parsed.data.provider}` : `${parsed.data.kind}_intake`,
        ...(at ? { occurredAt: at } : {}),
      });
      recorded++;
    } catch {
      failed++;
    }
  }
  return { recorded, already, rejected, failed };
}
