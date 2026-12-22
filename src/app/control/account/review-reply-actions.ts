"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { approveReply, editReply, skipReply, turnOffReplies, turnOnReplies } from "@/app/_lib/review-replies/owner";
import type { ReplyMessageCode } from "@/app/_lib/review-replies/copy";

/**
 * Issue #69: the owner's review reply actions. Every rule is checked again in
 * `owner.ts` on the server: the flag, the plan (Command only), the session's
 * own tenant, and the state machine. No production caller passes a Business
 * Profile poster, so an approval is stored and nothing posts (see `owner.ts`).
 */

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

function back(code: ReplyMessageCode): never {
  redirect(publicPath(`/account?replies=${code}#replies`));
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  return session;
}

export async function saveReplyAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  back(await editReply(session.slug, subscription, { reviewId: field(formData, "review"), text: field(formData, "text"), userId: session.accountId }));
}

export async function approveReplyAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  back(await approveReply(session.slug, subscription, { reviewId: field(formData, "review"), text: field(formData, "text"), seen: field(formData, "seen"), userId: session.accountId }));
}

export async function skipReplyAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  back(await skipReply(session.slug, subscription, { reviewId: field(formData, "review"), userId: session.accountId }));
}

export async function turnOnRepliesAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  back(await turnOnReplies(session.slug, subscription, { userId: session.accountId, checked: field(formData, "consent") === "yes" }));
}

export async function turnOffRepliesAction(): Promise<void> {
  const session = await signedIn();
  back(await turnOffReplies(session.slug));
}
