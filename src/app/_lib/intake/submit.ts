import type { ThrottleRule, ThrottleVerdict } from "@/app/_lib/accounts/throttle";
import { intakeValues, parseIntakeForm, type IntakeErrors, type IntakeValues } from "./schema";
import type { TradeIntakeTable } from "./store";

/**
 * The /start submission, apart from Next.js so it tests without a request.
 * The server action (`src/app/control/start/actions.ts`) supplies the store,
 * the throttle and the client address.
 *
 * Order: honeypot, shape, throttle, store. A filled honeypot gets the same
 * "sent" answer a person gets and stores nothing, so a bot learns nothing.
 * The throttle is the one /api/interest uses (shared insert-if-absent slots),
 * on its own keys.
 */

export const INTAKE_PER_CLIENT_PER_HOUR = 10;
export const INTAKE_PER_EMAIL_PER_HOUR = 3;

export type IntakeState =
  | { status: "idle" }
  | { status: "invalid"; errors: IntakeErrors; values: IntakeValues }
  | { status: "limited"; values: IntakeValues }
  | { status: "unavailable" }
  | { status: "sent" };

export const INTAKE_IDLE: IntakeState = { status: "idle" };

export function intakeThrottleRules(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `intake:client:${client}`, limit: INTAKE_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: `intake:email:${email.trim().toLowerCase()}`, limit: INTAKE_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export interface SubmitDeps {
  store: TradeIntakeTable | null;
  throttle: (rules: readonly ThrottleRule[]) => Promise<ThrottleVerdict>;
  client: string;
  now?: Date;
}

export async function submitIntake(form: FormData, deps: SubmitDeps): Promise<IntakeState> {
  if (!deps.store) return { status: "unavailable" };
  const parsed = parseIntakeForm(form);
  if (parsed.kind === "honeypot") return { status: "sent" };
  if (parsed.kind === "invalid") return { status: "invalid", errors: parsed.errors, values: parsed.values };

  const verdict = await deps.throttle(intakeThrottleRules(deps.client, parsed.data.email));
  if (!verdict.ok) return { status: "limited", values: intakeValues(form) };

  await deps.store.insert({ ...parsed.data, submittedAt: (deps.now ?? new Date()).toISOString() });
  return { status: "sent" };
}
