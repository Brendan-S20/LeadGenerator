"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestMagicLink } from "@/app/_lib/accounts/claim";
import { claimPath } from "@/app/_lib/accounts/claim-access";
import { retryMinutesOf } from "@/app/_lib/accounts/copy";
import { originFromHeaders } from "@/app/_lib/origin";

/**
 * Escape hatch for Next's `typedRoutes`, same reasoning as
 * `src/app/control/confirm/actions.ts`: redirects target the public
 * `/claim/...` path `middleware.ts` rewrites onto `/control/claim/...`, not
 * the file-system path itself.
 */
function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/**
 * The slug and the share token are bound arguments, which means they arrive
 * from the browser and are untrusted: `requestMagicLink` verifies the token
 * against the slug server side before anything else (security review
 * 2026-09-28, H1). A refusal of the gate redirects to the bare claim path,
 * which is the page's own 404, the same for every reason.
 */
export async function requestMagicLinkAction(slug: string, token: string, formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").trim();
  const origin = originFromHeaders(await headers());
  // Issue #895: every answer lands on the form's own block, not the top of a long page.
  const back = (extra: Readonly<Record<string, string>>) => publicPath(`${claimPath(slug, token, extra)}#send-link`);

  const result = await requestMagicLink(slug, email, { origin, previewToken: token });

  if (!result.ok) {
    if (result.reason === "unknown_slug") redirect(publicPath(`/claim/${encodeURIComponent(slug)}`));
    if (result.reason === "rate_limited") {
      // Issue #103: the page says when to try again.
      const minutes = retryMinutesOf(result.retryAfterSeconds);
      redirect(back({ error: "rate_limited", ...(minutes !== null ? { retry: String(minutes) } : {}) }));
    }
    redirect(back({ error: result.reason }));
  }
  redirect(back({ sent: "1" }));
}
