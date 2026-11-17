import { loadProspect } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { currentFakeBilling } from "@/app/_lib/billing/bootstrap";
import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { createSession, type AccountSession } from "./session";

/**
 * Two TEST subscribers for walking the portal (issue #172) under a local
 * `next dev`, files backend only. Nothing here runs anywhere else:
 * `fixtureSignInAllowed` is the gate, and the route that uses it answers 404
 * whenever it is false. The businesses are the invented Cobbanridge Roofing
 * sample under fixture slugs; the owners are `.invalid` addresses that can
 * receive nothing. No magic link is minted or opened: the route writes a
 * session to the local files store, the same thing the screenshot scripts do.
 *
 *   pending  an active TEST plan, pages waiting for the owner's review, two
 *            open change requests with due dates
 *   clear    an active TEST plan, the site live and reviewed, one request done
 *
 * The sites themselves are built once by `npm run portal:fixtures` (a fixture
 * replay through the QA gate, no model call); this module does the in-process
 * half: the plan through the fake checkout, the change requests in the
 * in-memory store files mode uses, and the session.
 */

export type PortalFixtureId = "pending" | "clear";

export interface PortalFixture {
  readonly id: PortalFixtureId;
  readonly slug: string;
  readonly email: string;
  readonly accountId: string;
}

export const PORTAL_FIXTURES: Readonly<Record<PortalFixtureId, PortalFixture>> = {
  pending: {
    id: "pending",
    slug: "fixture-portal-pending",
    email: "test-pending-owner@example.invalid",
    accountId: "acct_fixture_portal_pending",
  },
  clear: {
    id: "clear",
    slug: "fixture-portal-clear",
    email: "test-clear-owner@example.invalid",
    accountId: "acct_fixture_portal_clear",
  },
};

export function isPortalFixtureId(value: unknown): value is PortalFixtureId {
  return value === "pending" || value === "clear";
}

/** Names whose presence means a hosted store or a real provider could be reached. */
export const LIVE_ENV_NAMES: readonly string[] = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "DATABASE_URL",
  "POSTGRES_URL",
  "STRIPE_SECRET_KEY",
  "VERCEL",
  "VERCEL_ENV",
  // Provider credentials a local .env could hold: a fixture session must reach none of them.
  "HOSTING_VERCEL_TOKEN",
  "VERCEL_API_TOKEN",
  "RESEND_API_KEY",
  "NORTHLIGHT_SMTP_HOST",
  "NORTHLIGHT_SMTP_PASS",
  "GBP_MANAGER_REFRESH_TOKEN",
  "TWILIO_AUTH_TOKEN",
];

/**
 * Local development, the files backend named explicitly, and nothing that
 * reaches a hosted database, Stripe or Vercel. All four, or no.
 */
export function fixtureSignInAllowed(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.NODE_ENV !== "development") return false;
  if (env.DATA_BACKEND?.trim() !== "files") return false;
  return LIVE_ENV_NAMES.every((name) => !env[name] || env[name]!.trim() === "");
}

export type FixturePrepared = { readonly ok: true; readonly session: AccountSession } | { readonly ok: false; readonly why: "not_seeded" };

const DAY = 24 * 60 * 60 * 1000;

/** The plan, the requests and a fresh session for one fixture. Idempotent across visits. */
export async function preparePortalFixture(id: PortalFixtureId, now: Date = new Date()): Promise<FixturePrepared> {
  const f = PORTAL_FIXTURES[id];
  if (!(await loadProspect(f.slug))) return { ok: false, why: "not_seeded" };

  // The plan: through the same fake checkout local development uses, so the
  // provider read behind the plan lines answers. The fake lives in this
  // process, so after a restart the record is reset and bought again.
  const fake = currentFakeBilling();
  let record = await loadSubscription(f.slug);
  const known = record.activeSessionId
    ? await fake.subscriptions
        .inspect({ sessionId: record.activeSessionId })
        .then(() => true)
        .catch(() => false)
    : false;
  if (record.state !== "active" || !known) {
    await saveSubscription({
      ...emptySubscription(f.slug),
      state: "claimed",
      ownerEmail: f.email,
      accountId: f.accountId,
      claimedAt: now.toISOString(),
    });
    const { sessionId } = await fake.createCheckoutSession({ tenantSlug: f.slug, tier: "growth" });
    await fake.completeCheckout(sessionId);
    record = await loadSubscription(f.slug);
  }

  // The change requests, once per process (files mode keeps them in memory).
  const store = changeRequestStore();
  if ((await store.listForTenant(f.slug)).length === 0) {
    if (id === "pending") {
      const a = await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Add Saturday hours to the contact page",
        pagePath: "/contact",
        detail: "We are open 8 to noon on Saturdays now.",
        requestedAt: new Date(now.getTime() - 1 * DAY),
      });
      await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Change the hero photo to the crew shot",
        pagePath: "/",
        detail: null,
        requestedAt: new Date(now.getTime() - 3 * DAY),
      });
      await store.updateStatus(f.slug, a.id, "in_progress", now);
    } else {
      const done = await store.insert(f.slug, {
        requestedBy: f.accountId,
        summary: "Fix the spelling of our street",
        pagePath: "/contact",
        detail: null,
        requestedAt: new Date(now.getTime() - 5 * DAY),
      });
      await store.updateStatus(f.slug, done.id, "done", now);
    }
  }

  const session = await createSession({ accountId: f.accountId, email: f.email, slug: f.slug }, { now });
  return { ok: true, session };
}
