"use server";

import { after } from "next/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestAccountLinks } from "@/app/_lib/accounts/account-link";
import { originFromHeaders } from "@/app/_lib/origin";

/** Same escape hatch for `typedRoutes` as `./actions.ts`. */
function publicPath(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

/** The first address in `x-forwarded-for` (the platform's own), else `x-real-ip`, else one shared bucket. */
function clientKey(h: Headers): string {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = h.get("x-real-ip")?.trim();
  return (forwarded || real || "unknown").slice(0, 64);
}

/**
 * Issue #85, the signed-out /account form. Every request gets the same
 * redirect to `/account?link=sent`, which shows the one generic reply. The
 * lookup, the throttles and any send run after the response (`after()`), so
 * an address that owns a site is answered exactly as fast as one that does
 * not. Nothing about the outcome is logged.
 */
export async function requestAccountLinkAction(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "");
  const h = await headers();
  const origin = originFromHeaders(h);
  const client = clientKey(h);
  after(async () => {
    await requestAccountLinks(email, { origin, client }).catch(() => {
      console.error("[account-link] request failed");
    });
  });
  redirect(publicPath("/account?link=sent"));
}
