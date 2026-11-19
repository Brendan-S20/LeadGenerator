"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { submitOwnerChangeRequest } from "@/app/_lib/change-requests/store";
import { PAUSE_UNKNOWN, pauseOf } from "@/app/_lib/accounts/tenant-state";

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function submitChangeRequestAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const subscription = await loadSubscription(session.slug);
  // Issue #255: only an active plan can be paused; the provider's read is the
  // record. A failed read is not treated as paused (the page claims neither).
  const pause = subscription.state === "active" ? await pauseOf(session.slug) : null;
  const paused = pause !== null && pause !== PAUSE_UNKNOWN;
  const result = await submitOwnerChangeRequest(session.slug, subscription, {
    requestedBy: session.accountId,
    summary: String(formData.get("summary") ?? ""),
    pagePath: String(formData.get("pagePath") ?? ""),
    detail: String(formData.get("detail") ?? "") || null,
  }, { paused });
  if (!result.ok) redirect(publicPath(`/account?change=${result.reason}`));

  // TODO: when a notice is approved, add a transactional email through the
  // existing dev outbox path in src/lib/providers/email/outbox.ts.
  redirect(publicPath("/account?change=sent"));
}
