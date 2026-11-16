import { NextResponse, type NextRequest } from "next/server";
import { ACCOUNT_SESSION_COOKIE, ACCOUNT_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/accounts/session";
import { fixtureSignInAllowed, isPortalFixtureId, preparePortalFixture } from "@/app/_lib/accounts/portal-fixtures";

/**
 * LOCAL DEVELOPMENT ONLY (issue #172): signs the browser in as one of the two
 * TEST portal subscribers, `/account/fixture-sign-in?as=pending` or
 * `?as=clear`. 404 unless `fixtureSignInAllowed` (NODE_ENV development, the
 * files backend named explicitly, and no hosted database, Stripe or Vercel
 * variable present), 404 for any other `as`, and 404 until
 * `npm run portal:fixtures` has seeded the two fixture businesses. It signs
 * in only as those two fixture slugs, never as a tenant named in the request.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!fixtureSignInAllowed(process.env)) return notFound();
  const as = req.nextUrl.searchParams.get("as");
  if (!isPortalFixtureId(as)) return notFound();
  const prepared = await preparePortalFixture(as);
  if (!prepared.ok) return new NextResponse("Run npm run portal:fixtures first, then restart next dev.", { status: 404 });

  const res = NextResponse.redirect(new URL("/account", req.url), 303);
  res.cookies.set({
    name: ACCOUNT_SESSION_COOKIE,
    value: prepared.session.id,
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/",
    maxAge: ACCOUNT_SESSION_MAX_AGE_SECONDS,
  });
  return res;
}

function notFound(): NextResponse {
  return new NextResponse("Not found", { status: 404 });
}
