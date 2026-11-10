"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ownerReply, saveTextBackTemplate } from "@/app/_lib/sms/owner";
import { loadSmsTenant, smsDeps } from "@/app/_lib/sms/wiring";

/**
 * Issue #12: the owner replies from the inbox and approves or turns off the
 * missed-call text. Every rule is checked again on the server: the flag and
 * plan, registration, suppression, consent and quiet hours (`send.ts`).
 */

function to(outcome: string): never {
  redirect(`/account?texts=${outcome}#texts` as Parameters<typeof redirect>[0]);
}

async function tenant() {
  const session = await currentSession();
  if (!session) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  const t = await loadSmsTenant(session.slug).catch(() => null);
  if (!t) to("failed");
  return t;
}

export async function smsReplyAction(formData: FormData): Promise<void> {
  const t = await tenant();
  to(await ownerReply(t, { to: String(formData.get("to") ?? ""), body: String(formData.get("body") ?? "") }, smsDeps()));
}

export async function smsTemplateAction(formData: FormData): Promise<void> {
  const t = await tenant();
  to(await saveTextBackTemplate(t, String(formData.get("template") ?? ""), smsDeps()));
}

export async function smsTemplateOffAction(): Promise<void> {
  const t = await tenant();
  to(await saveTextBackTemplate(t, null, smsDeps()));
}
