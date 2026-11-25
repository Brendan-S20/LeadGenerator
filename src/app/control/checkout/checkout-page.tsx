import { notFound, redirect } from "next/navigation";
import { FunnelMark } from "@/app/_components/site-analytics";
import { providers } from "@/lib/providers";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { checkoutFakeAllowed, tierById } from "@/lib/providers/billing";
import { checkoutContextForAccount, contextLive, stripeCheckoutContextForAccount } from "@/app/_lib/billing/checkout-context";
import { backWithoutPayingLine, statusReaderOf } from "@/app/_lib/billing/checkout-lines";
import { tierSummary } from "@/app/_lib/billing/copy";
import { ensureBillingProvider } from "@/app/_lib/billing/bootstrap";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";
import { CheckoutView } from "./checkout-view";

/**
 * The checkout summary page for one session, both routes: the fake's own
 * path (`/checkout/fake/<id>`, where its approve settles a TEST session) and
 * the summary a hosted provider's session lands on first (`/checkout/<id>`,
 * whose button continues to the provider's page). What renders is keyed on
 * the session's own flag in its checkout context, never on the route.
 * Called and awaited by each route page, so the page returns plain markup.
 *
 * Only the signed-in account's own session renders (security review
 * 2026-09-28, M3): signed out goes to `/account`'s signed-out line; a
 * malformed id, a missing context, or a session opened for another tenant is
 * the same 404, so a pasted id reveals nothing about whose it is.
 */
export async function renderCheckoutPage({
  sessionId,
  q,
  approve,
  continueToPayment,
}: {
  sessionId: string;
  q: { error?: string; returned?: string };
  approve: (formData: FormData) => Promise<void>;
  continueToPayment: (formData: FormData) => Promise<void>;
}) {
  const account = await currentSession();
  if (!account) redirect("/account?error=signed_out" as Parameters<typeof redirect>[0]);
  // ADR-0067: with the embedded gate open, a checkout link opened earlier (hosted or
  // fake) never shows its summary or button; billing is on /account/billing. Nothing is read first.
  if (embeddedGate(account.slug).open) redirect("/account/billing" as Parameters<typeof redirect>[0]);
  // A fake session's context is on disk; a Stripe session's is read from
  // Stripe (ADR-0031), with the same own-tenant rule.
  const context = checkoutContextForAccount(sessionId, account.slug) ?? (await stripeCheckoutContextForAccount(sessionId, account.slug));
  if (!context) notFound();
  const live = contextLive(context);
  const tier = tierById(context.tier);
  const summary = tier ? tierSummary(tier.id) : null;
  // The provider read happens only on the cancel return; the line needs it.
  // The reader is the registry's, which only the fake fills; where the fake
  // is not allowed (issue #32) nothing is installed and there is no reader,
  // so no line, as on any failed read.
  const returned = q.returned === "1";
  const fakeAllowed = checkoutFakeAllowed(process.env);
  if (returned && fakeAllowed) ensureBillingProvider();
  const leftLine = returned ? await backWithoutPayingLine(sessionId, true, fakeAllowed ? statusReaderOf(providers().billing) : null) : null;
  // A hosted page on record (a Stripe session, test or live) continues there;
  // the button's words still follow the session's own flag.
  const hostedNext = live === true || Boolean(context.hostedUrl);
  // Funnel: a live Stripe session's summary, once per tab per session (never a test or fake one).
  const started = live === true && !returned ? <FunnelMark event="checkout_started" once={sessionId} props={{ tier: context.tier }} /> : null;
  return (
    <CheckoutView
      tier={tier}
      summary={summary}
      live={live}
      hosted={hostedNext}
      failed={Boolean(q.error)}
      leftLine={leftLine}
      action={hostedNext ? continueToPayment : approve}
      funnelMark={started}
    />
  );
}
