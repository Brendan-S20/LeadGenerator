"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { parseCustomerCsv, REVIEW_CSV_MAX_BYTES } from "@/app/_lib/review-requests/csv";
import { addReviewCustomers, cancelReviewReminder, removeReviewCustomer, reviewRequestsAvailable, type ReviewResult } from "@/app/_lib/review-requests/store";

/**
 * Issue #65: the owner adds past customers and takes one off. Every rule is
 * checked here and in the store, on the server: the flag, the plan
 * (Foundation is refused), the statement box, the address shape.
 */

function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

function back(q: Record<string, string>): never {
  redirect(publicPath(`/account?${new URLSearchParams(q).toString()}#reviews`));
}

function backWith(result: ReviewResult): never {
  if (result.ok) back({ reviews: "added", r_added: String(result.added), r_dup: String(result.duplicates) });
  back({ reviews: result.reason });
}

async function signedIn() {
  const session = await currentSession();
  if (!session) redirect(publicPath("/account?error=signed_out"));
  return session;
}

export async function addReviewCustomerAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  const result = await addReviewCustomers(session.slug, subscription, {
    customers: [{ name: field(formData, "name"), email: field(formData, "email") }],
    source: "owner_single",
    statementChecked: field(formData, "statement") === "yes",
    statedBy: session.accountId,
  });
  backWith(result);
}

export async function uploadReviewCustomersAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  const subscription = await loadSubscription(session.slug);
  // The plan and the box before the file is read.
  if (!reviewRequestsAvailable(subscription)) back({ reviews: "unavailable" });
  if (field(formData, "statement") !== "yes") back({ reviews: "statement" });
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) back({ reviews: "empty" });
  if (file.size > REVIEW_CSV_MAX_BYTES) back({ reviews: "too_big" });
  const parsed = parseCustomerCsv(await file.text());
  if (!parsed.ok) back(parsed.reason === "lines" ? { reviews: "lines", r_lines: (parsed.lines ?? []).join(",") } : { reviews: parsed.reason });
  const result = await addReviewCustomers(session.slug, subscription, {
    customers: parsed.rows,
    source: "owner_csv",
    statementChecked: true,
    statedBy: session.accountId,
  });
  backWith(result);
}

export async function removeReviewCustomerAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  back({ reviews: (await removeReviewCustomer(session.slug, field(formData, "id"))) ? "removed" : "not_found" });
}

/** Consent is withdrawable: the owner stops a reminder that has not gone out. */
export async function cancelReviewReminderAction(formData: FormData): Promise<void> {
  const session = await signedIn();
  back({ reviews: (await cancelReviewReminder(session.slug, field(formData, "id"))) ? "reminder_canceled" : "reminder_not_canceled" });
}
