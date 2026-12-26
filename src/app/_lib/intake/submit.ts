import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { intakeValues, parseIntakeForm, type IntakeErrors, type IntakeValues } from "./schema";
import type { TradeIntakeRecord, TradeIntakeWriter } from "./store";

/**
 * The /start submission, apart from Next.js so it tests without a request.
 * The server action (`src/app/control/start/actions.ts`) supplies the store,
 * the throttle and the client address.
 *
 * Order: honeypot, shape, throttle, store, then the new request notice to
 * ops (issue #39) and the sender's own confirmation, neither of which can
 * undo the store. A filled honeypot gets
 * the same "sent" answer a person gets, stores nothing and tells no one, so a
 * bot learns nothing.
 * The throttle is the one /api/interest uses (shared insert-if-absent slots),
 * on its own keys.
 */

export const INTAKE_PER_CLIENT_PER_HOUR = 10;
export const INTAKE_PER_EMAIL_PER_HOUR = 3;

export type IntakeState =
  | { status: "idle" }
  | { status: "invalid"; errors: IntakeErrors; values: IntakeValues }
  | { status: "limited"; values: IntakeValues }
  | { status: "unavailable"; values?: IntakeValues }
  | { status: "sent" };

export function intakeThrottleRules(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `intake:client:${client}`, limit: INTAKE_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: `intake:email:${email.trim().toLowerCase()}`, limit: INTAKE_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export interface SubmitDeps {
  store: TradeIntakeWriter;
  throttle: (rules: readonly ThrottleRule[]) => Promise<ThrottleVerdict>;
  client: string;
  now?: Date;
  /** The /start internal-traffic mark: the stored request is flagged as a test (0069). */
  isTest?: boolean;
  /**
   * Issue #39: tells ops a request was stored. Called once, only after the
   * insert succeeds. Whatever it does, the submission stands: a throw here is
   * swallowed, and the caller's own function logs its failures.
   */
  notify?: (record: TradeIntakeRecord) => Promise<unknown>;
  /** Queues the sender's confirmation email. Called once, only after the insert succeeds; a throw here is swallowed. */
  confirm?: (record: TradeIntakeRecord) => void;
}

export async function submitIntake(form: FormData, deps: SubmitDeps): Promise<IntakeState> {
  const parsed = parseIntakeForm(form);
  if (parsed.kind === "honeypot") return { status: "sent" };
  if (parsed.kind === "invalid") return { status: "invalid", errors: parsed.errors, values: parsed.values };

  // Issue #616: a store that throws keeps what the visitor typed.
  let verdict: ThrottleVerdict;
  try {
    verdict = await deps.throttle(intakeThrottleRules(deps.client, parsed.data.email));
  } catch {
    return { status: "unavailable", values: intakeValues(form) };
  }
  if (!verdict.ok) return { status: "limited", values: intakeValues(form) };

  const record: TradeIntakeRecord = { ...parsed.data, submittedAt: (deps.now ?? new Date()).toISOString(), ...(deps.isTest ? { isTest: true } : {}) };
  try {
    await deps.store.insert(record);
  } catch {
    return { status: "unavailable", values: intakeValues(form) };
  }
  if (deps.notify) {
    try {
      await deps.notify(record);
    } catch {
      // The request is stored; ops still sees it in the intake list.
    }
  }
  try {
    deps.confirm?.(record);
  } catch {
    // The request is stored, and a person replies either way.
  }
  return { status: "sent" };
}
