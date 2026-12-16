import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { defaultCustomerWriteDeps, lifecycleConfirmView, parseActAt, type CustomerWriteAction, type LifecycleRefusal } from "@/app/_lib/ops/customer-write";
import { REFUSAL_TEXT } from "../banners";
import { LifecycleConfirmBody } from "../sections";

/**
 * /ops/subscriptions/confirm. The confirm step for the three lifecycle writes
 * (ADR-0022 decision 6d; docs/03 INV-28 ruling 2026-09-27, L1 to L10).
 *
 *   pause   Changes what the customer is billed, his own live property: the
 *           TYPED tenant slug (L1). A reason from the closed list and a resume
 *           choice, neither with a default. The public site comes down (issue #251).
 *   cancel  The TYPED tenant slug. A reason from the closed list
 *           (`payment_failed` only while past due, and only with timing
 *           immediately) and the timing, with no default (L6).
 *   resend  A plain confirm. It goes to the address on file, which this page
 *           never shows; the operator never sees the link (L8).
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). The action and slug ride in the URL as plain identifiers; the
 * CSRF token is derived server-side from the operator's own session cookie and
 * placed in the form. The preflight is shown before anything is typed, so a
 * refusal by name is visible here; the handler runs it again on submit. A
 * read-only session sees the details and a note, but no form.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** Form-field refusals that bounce back here, plus the typed-slug miss. */
const FIELD_REFUSALS: ReadonlySet<string> = new Set(["reason_required", "timing_required", "resume_required", "payment_failed_needs_immediately"]);

function isAction(value: unknown): value is CustomerWriteAction {
  return value === "pause" || value === "cancel" || value === "resend";
}

export default async function OpsSubscriptionConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; slug?: string; refused?: string; at?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const action = isAction(q.action) ? q.action : null;
  const slug = typeof q.slug === "string" ? q.slug : "";
  if (action === null || !SLUG.test(slug)) notFound();

  const view = await lifecycleConfirmView(action, slug, defaultCustomerWriteDeps(), parseActAt(q.at));
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const bounced =
    q.refused === "typed_slug"
      ? "The typed slug did not match. Nothing was changed."
      : typeof q.refused === "string" && FIELD_REFUSALS.has(q.refused)
        ? `${REFUSAL_TEXT[q.refused as LifecycleRefusal]} Nothing was changed.`
        : null;

  return <LifecycleConfirmBody act={action} slug={slug} view={view} csrf={csrf} bounced={bounced} />;
}
