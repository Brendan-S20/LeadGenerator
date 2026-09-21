"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestMagicLink } from "@/app/_lib/accounts/claim";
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

export async function requestMagicLinkAction(slug: string, formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").trim();
  const h = await headers();
  const origin = originFromHeaders(h);

  const result = await requestMagicLink(slug, email, { origin });

  if (!result.ok) {
    redirect(publicPath(`/claim/${encodeURIComponent(slug)}?error=${result.reason}`));
  }
  redirect(publicPath(`/claim/${encodeURIComponent(slug)}?sent=1`));
}
