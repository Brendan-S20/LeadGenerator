import { NextResponse, type NextRequest } from "next/server";
import { ACCOUNT_SESSION_COOKIE, ACCOUNT_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/accounts/session";
import { fixtureSignInAllowed, isPortalFixtureId, OWNER_BYTES_LOCAL, preparePortalFixture } from "@/app/_lib/accounts/portal-fixtures";
import { galleryPhotoTables } from "@/app/_lib/owner-gallery/serve";
import { ownerBytesFor } from "@/app/_lib/photos/wiring";

/**
 * LOCAL DEVELOPMENT ONLY (issue #172): signs the browser in as one of the two
 * TEST portal subscribers, `/account/fixture-sign-in?as=pending`, `?as=clear`
 * or `?as=gallery` (the gallery one also needs NORTHLIGHT_OWNER_BYTES=memory,
 * the local in-memory owner photo store). 404 unless `fixtureSignInAllowed` (NODE_ENV development, the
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
  const prepared = await preparePortalFixture(as, new Date(), () =>
    process.env[OWNER_BYTES_LOCAL.name] === OWNER_BYTES_LOCAL.value ? { tables: galleryPhotoTables(), bytes: ownerBytesFor() } : null,
  );
  if (!prepared.ok) {
    const why =
      prepared.why === "owner_bytes"
        ? `Start next dev with ${OWNER_BYTES_LOCAL.name}=${OWNER_BYTES_LOCAL.value} for the gallery fixture.`
        : "Run npm run portal:fixtures first, then restart next dev.";
    return new NextResponse(why, { status: 404 });
  }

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
