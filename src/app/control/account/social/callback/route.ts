import { NextResponse, type NextRequest } from "next/server";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { originFromHeaders } from "@/app/_lib/origin";
import { finishSocialConnect } from "@/app/_lib/social/connect";
import { socialPostingLive } from "@/app/_lib/social/flag";
import { SOCIAL_STATE_COOKIE, SOCIAL_STATE_PATH } from "@/app/_lib/social/state";
import { appSocialDeps } from "@/app/_lib/social/wiring";
import { socialAnyOn, socialOn } from "@/app/_lib/test-site/switch";

/**
 * Where Facebook sends the owner back (issue #179): GET
 * `/account/social/callback?code=...&state=...`, or `?error=access_denied`
 * when they pressed Cancel. A Route Handler, so it can clear the state
 * cookie and redirect before anything renders.
 *
 * Refuses, redirecting to /account/social with a reason and reading
 * nothing from Meta: the flag off (404), no session, a state that does not
 * match the cookie set by the connect action, or a missing code. The code
 * is used once, here, and never stored or logged.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!socialAnyOn()) return new NextResponse(null, { status: 404 });
  const back = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/account/social?social=${reason}`, req.url), 303);
    res.cookies.set({ name: SOCIAL_STATE_COOKIE, value: "", httpOnly: true, sameSite: "lax", path: SOCIAL_STATE_PATH, maxAge: 0 });
    return res;
  };
  const session = await currentSession();
  if (!(session ? socialOn(session.slug) : socialPostingLive())) return new NextResponse(null, { status: 404 });
  if (!session) return NextResponse.redirect(new URL("/account?error=signed_out", req.url), 303);

  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back("denied");
  const state = q.get("state") ?? "";
  const expected = req.cookies.get(SOCIAL_STATE_COOKIE)?.value ?? "";
  if (!expected || !state || state !== expected) return back("state_mismatch");
  const code = q.get("code") ?? "";
  if (!code) return back("denied");

  let outcome: string;
  try {
    const out = await finishSocialConnect({ tenantSlug: session.slug, code, origin: originFromHeaders(req.headers) }, appSocialDeps());
    outcome = out.ok ? out.kind === "connected" ? "connected" : "choose" : out.reason === "disabled" ? "unavailable" : out.reason;
  } catch {
    outcome = "failed";
  }
  return back(outcome);
}
