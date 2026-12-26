"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { takeSlots } from "@/app/_lib/accounts/throttle";
import { sendStartConfirmation } from "@/app/_lib/intake/confirmation";
import { startFormServesNow } from "@/app/_lib/intake/serve";
import { intakeStoreFor } from "@/app/_lib/intake/store";
import { submitIntake, type IntakeState } from "@/app/_lib/intake/submit";
import { alertIntakeReceived, defaultIntakeAlertDeps } from "@/app/_lib/ops/intake-alert";
import { INTERNAL_FIELD, START_INTERNAL_HEADER, attributionFromForm } from "@/app/_lib/analytics/funnel";
import { trackFunnelServer } from "@/app/_lib/analytics/server";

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
 * timestamp only: never a name, an email, or a phone number. Each stored
 * request sends one new request alert to the support inbox (issue #39,
 * `src/app/_lib/ops/intake-alert.ts`); a failed alert never loses the request.
 * The sender's confirmation (`src/app/_lib/intake/confirmation.ts`) goes after
 * the response, so a slow or failed send cannot hold it up or lose it.
 */
export async function submitStartAction(_prev: IntakeState, form: FormData): Promise<IntakeState> {
  if (!startFormServesNow()) return { status: "unavailable" };
  // A honeypot answer also reads "sent"; only a stored request is counted.
  const inner = intakeStoreFor();
  let stored = false;
  const store: typeof inner = {
    ...inner,
    insert: async (record) => {
      const out = await inner.insert(record);
      stored = true;
      return out;
    },
  };
  // The browser's own internal-traffic mark (INTERNAL_FIELD), or, issue #305, the
  // middleware's mark for a POST to `/start?internal=1`, which holds with JavaScript off.
  // Either is untrusted, but the only thing it can do is hide the sender's own request
  // from the counts.
  const h = await headers();
  const isTest = form.get(INTERNAL_FIELD) === "1" || h.get(START_INTERNAL_HEADER) === "1";
  const client = clientKey(h);
  const result = await submitIntake(form, {
    store,
    isTest,
    throttle: (rules) => takeSlots(rules),
    client,
    notify: (record) => alertIntakeReceived(record, defaultIntakeAlertDeps()),
    confirm: (record) => after(() => sendStartConfirmation(record.email, client)),
  });
  if (result.status !== "sent") return result;
  console.log(`[intake] ${new Date().toISOString()}`);
  if (stored && !isTest) trackFunnelServer("intake_submitted", attributionFromForm(form));
  redirect(publicPath("/start?sent=1"));
}
