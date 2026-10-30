"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { bookCall, cancelCall, moveCall, type CallOutcome, type CallParty } from "@/app/_lib/command-service/calls";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { transactionalEmailFromEnv } from "@/lib/providers/email/select";
import { callablePhone } from "@/app/_lib/accounts/phone-gate";

/**
 * Issue #70: the Command owner books, moves and cancels the quarterly call.
 * Every rule is checked again on the server, in `calls.ts`: the flag, the
 * plan, the time still open and at least 24 hours away.
 */

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

function back(outcome: CallOutcome): never {
  const value = outcome.ok ? outcome.kind : outcome.reason === "missing" ? "failed" : outcome.reason;
  redirect(publicPath(`/account?call=${value}#call`));
}

async function context() {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const [subscription, prospect] = await Promise.all([loadSubscription(session.slug), loadProspect(session.slug)]);
  const party: CallParty = {
    businessName: prospect?.facts.displayName ?? session.slug,
    hasPhone: callablePhone(prospect?.facts) !== null,
    ownerEmail: session.email,
    timeZone: ownerTimeZone(prospect?.facts.region),
  };
  return { session, subscription, party, deps: { email: transactionalEmailFromEnv() } };
}

export async function bookCallAction(formData: FormData): Promise<void> {
  const { session, subscription, party, deps } = await context();
  back(await bookCall(session.slug, subscription, { slotId: field(formData, "slot"), by: `owner:${session.accountId}`, party }, deps));
}

export async function moveCallAction(formData: FormData): Promise<void> {
  const { session, subscription, party, deps } = await context();
  back(await moveCall(session.slug, subscription, { bookingId: field(formData, "booking"), slotId: field(formData, "slot"), by: `owner:${session.accountId}`, party }, deps));
}

export async function cancelCallAction(formData: FormData): Promise<void> {
  const { session, subscription, party, deps } = await context();
  back(await cancelCall(session.slug, subscription, { bookingId: field(formData, "booking"), actor: "owner", party }, deps));
}
