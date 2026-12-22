import { NextResponse, type NextRequest } from "next/server";
import { verifyMagicLinkToken } from "@/app/_lib/accounts/magic-link";
import { consumeMagicLink } from "@/app/_lib/accounts/magic-link-use";
import { claimOwnerIfUnowned } from "@/app/_lib/accounts/claim-owner";
import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { ACCOUNT_SESSION_COOKIE, ACCOUNT_SESSION_MAX_AGE_SECONDS, createSession } from "@/app/_lib/accounts/session";
import { loadSubscription } from "@/app/_lib/billing/store";

/**
 * Magic-link landing. GET `/account/verify?token=...`. A Route Handler, not a
 * page, because it has to set an httpOnly cookie and redirect before any
 * component renders, the same reason `middleware.ts` is a function and not a
 * layout.
 *
 * Single use (INV-28 ruling 2026-09-27): after the token's MAC, expiry and
 * owner checks pass, its use is recorded (`magic-link-use.ts`) BEFORE a
 * session exists. A second use of the same link finds the record and signs
 * nobody in (`used`); with no record store for this backend it refuses
 * (`single_use_unavailable`) rather than fall back to a replayable link.
 *
 * The owner email is written here and nowhere on the claim form (security
 * review 2026-09-28, H1): after the link's use is recorded, a tenant with no
 * owner yet takes this link's address as its owner through
 * `claimOwnerIfUnowned`, a write conditional on the owner still being null.
 * Losing that race, or finding a different owner, signs nobody in.
 *
 * Every rejection redirects to `/account?error=<reason>` rather than
 * rendering here, so the failure copy lives in one place (`/account`'s own
 * page) instead of being duplicated between a route handler and a page.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get("token");
  if (!token) return redirectWithError(req, "missing_token");

  const verdict = await verifyMagicLinkToken(token);
  if (!verdict.ok) {
    if (verdict.reason !== "expired") return redirectWithError(req, verdict.reason);
    const owned = await loadSubscription(verdict.slug).then((s) => s.ownerEmail === verdict.email, () => false);
    return redirectWithError(req, forEmailBox("expired", owned));
  }

  let subscription: Awaited<ReturnType<typeof loadSubscription>>;
  try {
    subscription = await loadSubscription(verdict.slug);
  } catch {
    return redirectWithError(req, forEmailBox("sign_in_failed", false));
  }
  // Issue #898: the /account email box mails only a site's owner on record.
  let owned = subscription.ownerEmail === verdict.email;
  // A subscription whose owner email no longer matches the token's is either
  // a stale link from before an email correction, or an attempt to replay a
  // link against an account that no longer owns this claim. Either way, the
  // link does not sign anyone in silently.
  if (subscription.ownerEmail && subscription.ownerEmail !== verdict.email) {
    return redirectWithError(req, "email_mismatch");
  }

  // The account is resolved before the link's use is recorded: it is
  // idempotent and grants nothing on its own, and a store failure here must
  // not burn a link that signed nobody in (issue #102).
  let account: Awaited<ReturnType<typeof getOrCreateAccount>>;
  try {
    account = await getOrCreateAccount(verdict.email);
  } catch {
    return redirectWithError(req, forEmailBox("sign_in_failed", owned));
  }

  let use: Awaited<ReturnType<typeof consumeMagicLink>>;
  try {
    use = await consumeMagicLink(token, verdict.expiresAt);
  } catch {
    // The store failed before it answered: nobody is signed in, and the copy
    // sends the owner for a fresh link.
    return redirectWithError(req, forEmailBox("sign_in_failed", owned));
  }
  if (!use.ok) return redirectWithError(req, use.reason === "used" ? forEmailBox("used", owned) : use.reason);

  let session: Awaited<ReturnType<typeof createSession>>;
  try {
    if (!subscription.ownerEmail) {
      const owner = await claimOwnerIfUnowned({ slug: verdict.slug, email: verdict.email, accountId: account.id });
      if (!owner.ok) return redirectWithError(req, owner.reason);
      owned = true;
    }
    session = await createSession({ accountId: account.id, email: verdict.email, slug: verdict.slug });
  } catch {
    // The use is recorded and stays recorded: un-recording it would reopen a
    // replay window. The copy sends the owner for a fresh link.
    return redirectWithError(req, forEmailBox("sign_in_failed_used", owned));
  }

  const res = NextResponse.redirect(new URL("/account", req.url), 303);
  res.cookies.set({
    name: ACCOUNT_SESSION_COOKIE,
    value: session.id,
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: ACCOUNT_SESSION_MAX_AGE_SECONDS,
  });
  return res;
}

/** `_unclaimed` keeps the claim-page line: the email box would mail this address nothing. */
function forEmailBox(reason: "expired" | "used" | "sign_in_failed" | "sign_in_failed_used", owned: boolean): string {
  if (owned) return reason;
  return `${reason === "sign_in_failed_used" ? "sign_in_failed" : reason}_unclaimed`;
}

function redirectWithError(req: NextRequest, reason: string): NextResponse {
  const url = new URL("/account", req.url);
  url.searchParams.set("error", reason);
  return NextResponse.redirect(url, 303);
}
