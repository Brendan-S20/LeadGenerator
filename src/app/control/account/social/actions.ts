"use server";

import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { originFromHeaders } from "@/app/_lib/origin";
import { chooseSocialPage, disconnectSocial, startSocialConnect } from "@/app/_lib/social/connect";
import { SOCIAL_STATE_COOKIE, SOCIAL_STATE_MAX_AGE_SECONDS, SOCIAL_STATE_PATH } from "@/app/_lib/social/state";
import { appSocialDeps, appSocialStore } from "@/app/_lib/social/wiring";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * The owner's own /account/social (issue #179). "use server": form posts.
 * The tenant is the signed-in session's, never a form field. Connect and
 * choose refuse before any read while SOCIAL_POSTING_LIVE is off;
 * disconnect stays available (the INV-5 rule).
 *
 * The OAuth `state` is a random value set in an httpOnly cookie scoped to
 * the callback, which compares it to the value Facebook sends back, so a
 * code can only land in the browser that started the connect.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

export async function connectSocialAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!socialOn(session.slug)) redirect(to("/account"));
  const h = await headers();
  const origin = originFromHeaders(h);
  const state = randomBytes(24).toString("base64url");
  let target: string;
  try {
    const out = startSocialConnect({ tenantSlug: session.slug, origin, state }, appSocialDeps());
    if (out.ok) {
      const jar = await cookies();
      jar.set({ name: SOCIAL_STATE_COOKIE, value: state, httpOnly: true, sameSite: "lax", secure: origin.startsWith("https:"), path: SOCIAL_STATE_PATH, maxAge: SOCIAL_STATE_MAX_AGE_SECONDS });
      target = out.url;
    } else {
      target = `/account/social?social=${out.reason === "disabled" ? "unavailable" : out.reason}`;
    }
  } catch {
    target = "/account/social?social=failed";
  }
  redirect(to(target));
}

export async function chooseSocialPageAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!socialOn(session.slug)) redirect(to("/account"));
  const choiceId = String(formData.get("choice") ?? "");
  let outcome: string;
  try {
    const out = /^[0-9a-f-]{36}$/i.test(choiceId) ? await chooseSocialPage({ tenantSlug: session.slug, choiceId }, appSocialDeps()) : ({ ok: false, reason: "choice_expired" } as const);
    outcome = out.ok ? "connected" : out.reason === "disabled" ? "unavailable" : out.reason;
  } catch {
    outcome = "failed";
  }
  redirect(to(`/account/social?social=${outcome}`));
}

export async function disconnectSocialAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  let outcome: string;
  try {
    const out = await disconnectSocial(session.slug, { store: appSocialStore() });
    outcome = out.ok ? "disconnected" : out.reason;
  } catch {
    outcome = "failed";
  }
  redirect(to(socialOn(session.slug) ? `/account/social?social=${outcome}` : "/account"));
}
