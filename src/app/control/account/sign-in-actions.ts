"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requestAccountLinks } from "@/app/_lib/accounts/account-link";
import { originFromHeaders } from "@/app/_lib/origin";

/** Same escape hatch for Next's `typedRoutes` as `./actions.ts`. */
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
 * Issue #85: the signed-out /account form. Every request gets the same
 * redirect to the same one-line reply, and the work (throttles, lookup,
 * sends) runs after the response through `after()`, so neither the answer
 * nor its timing says whether the address owns a site. See
 * `src/app/_lib/accounts/account-link.ts`.
 */
export async function requestAccountLinkAction(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").slice(0, 512);
  const h = await headers();
  const origin = originFromHeaders(h);
  const ip = clientKey(h);
  after(async () => {
    try {
      await requestAccountLinks(email, { origin, ip });
    } catch {
      // A store or throttle failure sends nothing. The address is not logged.
      console.log(`[account-link] failed ${new Date().toISOString()}`);
    }
  });
  redirect(publicPath("/account?link=sent"));
}
