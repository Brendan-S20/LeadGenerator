"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadProspect } from "@/app/_lib/sites/store";
import { optInOwner, withdrawOwner } from "@/app/_lib/directory/owner";
import { directoryStore } from "@/app/_lib/directory/wiring";

/**
 * Issue #125: the owner lists the business in the directory, changes its
 * trade, or removes the listing. Every rule is checked again on the server in
 * `owner.ts`: the flag, the trade, the agreement box.
 */

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function directoryOptInAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const prospect = await loadProspect(session.slug);
  const outcome = await optInOwner(
    session.slug,
    {
      trade: String(formData.get("trade") ?? ""),
      agreed: formData.get("agree") === "yes",
      businessName: prospect?.facts.displayName ?? session.slug,
      by: `owner:${session.accountId}`,
    },
    { store: directoryStore() },
  );
  redirect(publicPath(`/account?directory=${outcome}#directory`));
}

export async function directoryWithdrawAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  const outcome = await withdrawOwner(session.slug, { store: directoryStore() });
  redirect(publicPath(`/account?directory=${outcome}#directory`));
}
