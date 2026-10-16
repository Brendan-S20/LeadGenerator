"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { START_FORM_LIVE, startFormServes } from "@/app/_lib/intake/flag";
import { currentIntakeBackend, INTAKE_POSTGRES_WIRED, intakeStoreFor } from "@/app/_lib/intake/store";
import { submitIntake, type IntakeState } from "@/app/_lib/intake/submit";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/** The first address in `x-forwarded-for` (the platform's own), else `x-real-ip`, else one shared bucket. */
function clientKey(h: Headers): string {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = h.get("x-real-ip")?.trim();
  return (forwarded || real || "unknown").slice(0, 64);
}

/**
 * The /start form's action. Checks the same gate the page does, because an
 * action is reachable by POST whether or not the page serves. On success it
 * redirects to `/start?sent=1`, so a reload does not post again. Logs a
 * timestamp only: never a name, an email, or a phone number.
 */
export async function submitStartAction(_prev: IntakeState, form: FormData): Promise<IntakeState> {
  const backend = currentIntakeBackend();
  if (!startFormServes({ live: START_FORM_LIVE, backend, postgresWired: INTAKE_POSTGRES_WIRED })) {
    return { status: "unavailable" };
  }
  const result = await submitIntake(form, {
    store: intakeStoreFor(backend),
    throttle: (rules) => takeSlots(rules),
    client: clientKey(await headers()),
  });
  if (result.status !== "sent") return result;
  console.log(`[intake] ${new Date().toISOString()}`);
  redirect(publicPath("/start?sent=1"));
}
