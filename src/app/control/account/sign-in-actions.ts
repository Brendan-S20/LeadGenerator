"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { admitAccountLink, type AccountLinkAdmission } from "@/app/_lib/accounts/account-link";
import { retryMinutesOf } from "@/app/_lib/accounts/copy";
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
 * Issue #85, the signed-out `/account` form. Every admitted request gets the
 * same redirect and the same line, whatever the address. The lookup and send
 * run after the response (`after()`), so the time taken says nothing either.
 * `admitAccountLink` decides who gets a link.
 *
 * Issue #103: the throttle is decided before the response, and a throttled
 * request is told when to try again (`?link=wait&retry=N`). The throttle
 * counts requests, never owners, so that answer says nothing about the
 * address. An invalid address keeps the generic line.
 */
export async function requestAccountLinkAction(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").slice(0, 512);
  const h = await headers();
  const origin = originFromHeaders(h);
  const client = clientKey(h);
  let admission: AccountLinkAdmission | null = null;
  try {
    admission = await admitAccountLink(email, { origin, client });
  } catch (err) {
    console.error(`[account-link] failed: ${err instanceof Error ? err.name : "unknown"}`);
  }
  if (admission?.kind === "rate_limited") {
    console.log("[account-link] rate_limited");
    const minutes = retryMinutesOf(admission.retryAfterSeconds);
    redirect(publicPath(`/account?link=wait${minutes !== null ? `&retry=${minutes}` : ""}`));
  }
  if (admission?.kind === "admitted") {
    const run = admission.run;
    after(async () => {
      try {
        const outcome = await run();
        // The kind only: never the address, the slugs or the count.
        console.log(`[account-link] ${outcome.kind}`);
      } catch (err) {
        console.error(`[account-link] failed: ${err instanceof Error ? err.name : "unknown"}`);
      }
    });
  } else if (admission) {
    console.log(`[account-link] ${admission.kind}`);
  }
  redirect(publicPath("/account?link=sent"));
}
