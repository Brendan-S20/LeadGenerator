import { NextResponse, type NextRequest } from "next/server";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import { operatorSessionIsLive } from "@/app/_lib/ops/require-operator";
import { loadOpsSitePage } from "@/app/_lib/ops/site-view";
import { refusalBody } from "@/app/_lib/preview-gate";
import { OPS_SITE_CSP } from "@/app/site/csp";

/**
 * /ops/prospects/<slug>/site[/<path>]. The operator's view of a generated
 * site's stored pages, from the control host. Sprint 2026-09-24-n.
 *
 * A route handler, not a page, for the reason `/site`'s route gives: a stored
 * site is a complete HTML document and cannot render inside the ops layout's
 * own `<html><body>`. That also means the ops layout's gate never runs here,
 * so this handler checks the operator session itself, first, before any store
 * read, with the same decision `requireOperator` makes: `checkOperatorSession`
 * on the cookie, then `operatorSessionIsLive`, which refuses a revoked,
 * expired or disabled named session by its row (security review M4).
 * Every refusal is the same 404 (ADR-0008's posture, `gate.ts` property 2).
 *
 * Read only. `loadOpsSitePage` reads the finished site and nothing else; no
 * generation is ever triggered from here, and a slug with no ready site gets
 * a plain text note. Navigation stays inside the view through the href
 * rewrite described in `site-view.ts`.
 *
 * Headers on every response, refusals included: `X-Robots-Tag: noindex,
 * nofollow` and `Cache-Control: no-store, private` (INV-10, the middleware's
 * and `/site`'s discipline). Served pages also carry `Content-Security-Policy:
 * sandbox`, which leaves the document's bytes untouched but gives it an
 * opaque origin with scripts off: the stored site is tenant content and is
 * now being served on the same origin as the ops console, so it must not be
 * able to act as that origin. Stored sites carry no executable script (the
 * one `<script>` is JSON-LD data) and no forms, so nothing they do breaks,
 * and a link click in a sandboxed top-level document still navigates. The
 * tenant site's own policy (`TENANT_SITE_CSP`, security review M1) follows
 * `sandbox` in the same header (`OPS_SITE_CSP`), so script, plugins, `<base>` and any load
 * from another host are refused here exactly as on the tenant host. Fonts
 * load from `/_fonts` on this host (INV-30 B3), whose `Access-Control-Allow-
 * Origin: *` is what lets the opaque-origin document use them.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE_HEADERS = {
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
} as const;

function respond(body: string, status: number, contentType: "html" | "text", extra: Record<string, string> = {}): NextResponse {
  return new NextResponse(body, {
    status,
    headers: {
      ...BASE_HEADERS,
      "content-type": contentType === "html" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
      ...extra,
    },
  });
}

function refuse(): NextResponse {
  return respond(refusalBody(), 404, "html");
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; path?: string[] }> },
): Promise<NextResponse> {
  const verdict = checkOperatorSession(req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null);
  // The signature alone is not admission: a named session's row must be live
  // (not revoked, not expired, operator not disabled), as every page requires.
  if (!(await operatorSessionIsLive(verdict))) return refuse();

  const { slug, path } = await params;
  const view = await loadOpsSitePage(slug, path ?? []);

  switch (view.status) {
    case "invalid_slug":
      return refuse();
    case "no_site":
      return respond(
        `No ready site is stored for ${view.slug}. Nothing was generated; this view only reads.\n`,
        404,
        "text",
      );
    case "no_page":
      return respond(`The stored site for ${view.slug} has no page at ${view.path}.\n`, 404, "text");
    case "page":
      return respond(view.html, 200, "html", { "content-security-policy": OPS_SITE_CSP });
  }
}
