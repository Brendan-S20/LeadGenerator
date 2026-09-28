import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { selectDataBackend } from "@/app/_lib/data-backend";

/**
 * `/billing/fake-portal/<session id>`: where the billing fake's
 * `subscriptions.portalSession` sends the browser (`src/lib/providers/billing/
 * fake.ts`), so "Update your card" in files-mode development lands on a page
 * rather than a 404. A development stand-in for Stripe's card update page,
 * files mode only: under DATA_BACKEND=postgres it is the plain 404, because
 * there the portal is Stripe's and this path is never a destination.
 *
 * It changes nothing. It has no card field, no form and no control; the only
 * way on is back to /account, which says nothing about a card being updated
 * (docs/03 INV-28, sprint hh ruling: the state line moves on the webhook
 * alone). Not a customer surface: no real customer reaches files mode.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9_]{1,200}$/;

export default async function FakePortalPage({ params }: { params: Promise<{ sessionId: string }> }) {
  if (selectDataBackend() === "postgres") notFound();
  const { sessionId } = await params;
  if (!SESSION_ID.test(sessionId)) notFound();
  return (
    <main className="np-container-narrow" style={{ padding: "40px 20px 96px" }}>
      <div className="np-banner-test">TEST MODE. Development stand-in for the card update page.</div>
      <h1 className="np-h1" style={{ margin: "24px 0 12px" }}>
        Card update (test)
      </h1>
      <p className="np-body">In production this page is Stripe&apos;s. Nothing on this page changes a card or a plan.</p>
      <p className="np-body">
        <a href="/account">Back to your account</a>
      </p>
    </main>
  );
}
