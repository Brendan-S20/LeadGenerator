"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { checkOwnerDomain, connectOwnerDomain, removeTenantDomain } from "@/app/_lib/domains/owner";

/** Owner domain actions (ADR-0030). The slug comes from the session only. */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function connectDomainAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const sub = await loadSubscription(session.slug);
  const result = await connectOwnerDomain(session.slug, session.accountId, sub, String(formData.get("domain") ?? ""));
  redirect(to(result.ok ? "/account?tab=plan#domain-h" : `/account?domain=${result.reason}#domain-h`));
}

export async function checkDomainAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const sub = await loadSubscription(session.slug);
  const result = await checkOwnerDomain(session.slug, session.accountId, sub);
  redirect(to(result.ok ? "/account?tab=plan#domain-h" : `/account?domain=${result.reason}#domain-h`));
}

export async function removeDomainAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const result = await removeTenantDomain(session.slug, session.accountId, "remove");
  redirect(to(result.ok ? "/account?domain=removed#domain-h" : `/account?domain=${result.reason}#domain-h`));
}
