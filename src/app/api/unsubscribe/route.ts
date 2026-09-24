import type { NextRequest } from "next/server";
import { appendSuppression, isSuppressed } from "@/app/_lib/suppression/store";
import {
  UNSUBSCRIBE_ADDRESS_PARAM,
  UNSUBSCRIBE_TOKEN_PARAM,
  readUnsubscribeParams,
} from "@/lib/providers/outbound";
import { confirmPage, donePage, failedPage, invalidPage } from "./html";
import { verifyUnsubscribeToken } from "./token";

/**
 * The unsubscribe endpoint, INV-25 item 4.
 *
 * No session and no cookie, by construction: this handler never reads a
 * cookie or an auth header and never sets one, and `src/middleware.ts`
 * excludes `/api/` from its matcher, so no host gate, preview gate or sign-in
 * stands in front of it on any host. 16 CFR 316.5 forbids requiring anything
 * beyond visiting a single web page.
 *
 * WHY GET DOES NOT UNSUBSCRIBE. Corporate mail security scanners (link
 * rewriters and pre-delivery sandboxes) fetch every link in a message with
 * GET before the recipient ever sees it. If GET recorded the opt-out, every
 * recipient behind such a scanner would be silently unsubscribed on delivery,
 * which is the known scanner-click problem; it would also make our suppression
 * list a record of scanners rather than of people's requests. So GET renders
 * one line and one button, and has no side effect at all. POST records. This
 * is also the shape RFC 8058 one-click unsubscribe uses: a mail client's
 * native unsubscribe button POSTs `List-Unsubscribe=One-Click` to this same
 * URL with the link parameters in the query string, and that POST is honored
 * below with no page in between.
 *
 * The link is `?a=<base64url address>&t=<token>`, built by the outbound
 * provider (`src/lib/providers/outbound/unsubscribe.ts` owns the shape and
 * the parser); the token is verified here against the address, with the
 * secret only this side holds.
 *
 * On a valid token the append to the suppression store is synchronous and
 * durable (fsynced) BEFORE the success page is returned. If the append throws,
 * the response is a 500 that says nothing was recorded, never the success
 * page. Idempotent: an address already suppressed gets the same success page
 * and no second event. An invalid token gets the same 400 page whatever was
 * wrong with it, and never a hint about any address.
 *
 * Logs nothing that identifies a person: no address, no token, no domain.
 */

export const dynamic = "force-dynamic";

const HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  // The token is in the URL; nothing on these pages may carry it elsewhere.
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function html(body: string, status: number): Response {
  return new Response(body, { status, headers: HEADERS });
}

export async function GET(req: NextRequest): Promise<Response> {
  return html(confirmPage(req.nextUrl.searchParams), 200);
}

/**
 * The link parameters from the form body (the confirm page's button), else
 * from the query string (RFC 8058 one-click, where the body carries only
 * `List-Unsubscribe=One-Click`).
 */
async function linkParams(req: NextRequest): Promise<{ params: URLSearchParams; oneClick: boolean }> {
  const fromBody = new URLSearchParams();
  let oneClick = false;
  try {
    const form = await req.formData();
    for (const name of [UNSUBSCRIBE_ADDRESS_PARAM, UNSUBSCRIBE_TOKEN_PARAM]) {
      const value = form.get(name);
      if (typeof value === "string" && value.length > 0) fromBody.set(name, value);
    }
    oneClick = form.get("List-Unsubscribe") === "One-Click";
  } catch {
    // No body, or not a form body. The query string may still carry them.
  }
  const complete = fromBody.has(UNSUBSCRIBE_ADDRESS_PARAM) && fromBody.has(UNSUBSCRIBE_TOKEN_PARAM);
  return { params: complete ? fromBody : req.nextUrl.searchParams, oneClick };
}

export async function POST(req: NextRequest): Promise<Response> {
  const { params, oneClick } = await linkParams(req);
  const link = readUnsubscribeParams(params);
  const verdict = link ? await verifyUnsubscribeToken(link.email, link.token) : { ok: false as const };
  if (!verdict.ok) return html(invalidPage(), 400);

  try {
    if (!(await isSuppressed(verdict.email))) {
      await appendSuppression({
        email: verdict.email,
        reason: "unsubscribe",
        source: oneClick ? "one_click" : "unsubscribe_page",
      });
    }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.error(`[unsubscribe] ${new Date().toISOString()} append failed ${typeof code === "string" ? code : "unknown"}`);
    return html(failedPage(), 500);
  }

  return html(donePage(), 200);
}
