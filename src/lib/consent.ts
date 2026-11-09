import type { ActionClass } from "@/lib/providers/types";

/**
 * Consent. ADR-0004, INV-1, INV-2.
 *
 * Google's API policy forbids automating review replies, listing edits, posts,
 * or any other action on a merchant's behalf without prior specific and express
 * consent, and requires notifying them within 48 hours of any change made.
 *
 * Every write path goes through `withConsent`. There is no second path. If a
 * feature cannot name a live grant for its action class, the feature is wrong,
 * not the constraint.
 */

export class ConsentError extends Error {
  constructor(
    readonly tenantId: string,
    readonly actionClass: ActionClass,
  ) {
    super(
      `No live consent grant for tenant ${tenantId}, class "${actionClass}". ` +
        "Refusing to act on the customer's behalf. See docs/03-compliance.md INV-1.",
    );
    this.name = "ConsentError";
  }
}

/**
 * The act ran and the customer's account at the third party may have changed,
 * but its `action_log` row was not written. No notice will go and the 36-hour
 * alert cannot see it, so the caller must raise this to the operator rather
 * than retry the act. INV-2. Carries identifiers only.
 */
export class ConsentRecordError extends Error {
  constructor(
    readonly tenantId: string,
    readonly actionClass: ActionClass,
    readonly action: string,
    readonly consentGrantId: string,
  ) {
    super(
      `The ${actionClass} action "${action}" ran for tenant ${tenantId} on grant ${consentGrantId}, ` +
        "but its action_log row was not written. Alert the operator; do not retry the action.",
    );
    this.name = "ConsentRecordError";
  }
}

export interface ConsentGrant {
  id: string;
  tenantId: string;
  class: ActionClass;
  grantedAt: Date;
  revokedAt: Date | null;
}

export interface ConsentStore {
  liveGrant(tenantId: string, actionClass: ActionClass): Promise<ConsentGrant | null>;
  recordAction(args: {
    tenantId: string;
    consentGrantId: string;
    class: ActionClass;
    action: string;
    target?: string;
    payload?: unknown;
  }): Promise<{ actionLogId: string }>;
}

/**
 * Runs `act` only if a live grant exists, and records what was done against the
 * grant it relied on. The recorded row is what drives the 48-hour notification
 * job, so an action that is not recorded here is an action the customer is
 * never told about, which is itself a policy violation.
 */
export async function withConsent<T>(
  store: ConsentStore,
  args: {
    tenantId: string;
    class: ActionClass;
    action: string;
    target?: string;
    /** What the row records about the result. Defaults to `{ ok: true }` for a defined result. */
    payload?: (result: T) => unknown;
  },
  act: (grant: ConsentGrant) => Promise<T>,
): Promise<T> {
  const grant = await store.liveGrant(args.tenantId, args.class);
  if (!grant) throw new ConsentError(args.tenantId, args.class);

  const result = await act(grant);

  try {
    await store.recordAction({
      tenantId: args.tenantId,
      consentGrantId: grant.id,
      class: args.class,
      action: args.action,
      target: args.target,
      payload: args.payload ? args.payload(result) : result === undefined ? undefined : { ok: true },
    });
  } catch {
    throw new ConsentRecordError(args.tenantId, args.class, args.action, grant.id);
  }

  return result;
}
