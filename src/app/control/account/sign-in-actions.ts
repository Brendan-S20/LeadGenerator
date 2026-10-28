"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requestAccountLink } from "@/app/_lib/accounts/account-link";
import { originFromHeaders } from "@/app/_lib/origin";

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
 * Issue #85, the signed-out `/account` form. Every request gets the same
 * redirect and the same line, whatever the address. The lookup, throttle and
 * send run after the response (`after()`), so the time taken says nothing
 * either. `requestAccountLink` decides who gets a link.
 */
export async function requestAccountLinkAction(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").slice(0, 512);
  const h = await headers();
  const origin = originFromHeaders(h);
  const client = clientKey(h);
  after(async () => {
    try {
      const outcome = await requestAccountLink(email, { origin, client });
      // The kind only: never the address, the slugs or the count.
      console.log(`[account-link] ${outcome.kind}`);
    } catch (err) {
      console.error(`[account-link] failed: ${err instanceof Error ? err.name : "unknown"}`);
    }
  });
  redirect(publicPath("/account?link=sent"));
}
