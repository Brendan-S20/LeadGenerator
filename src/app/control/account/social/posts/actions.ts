"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadProspect } from "@/app/_lib/sites/store";
import { RETRYABLE_FAILURES } from "@/app/_lib/social/post-copy";
import { holdsPostsGrant, ownerAllowPosting, ownerApprovePost, ownerEditPost, ownerRetryPost, ownerSkipPost, ownerStopPosting, setPostingMode, type OwnerPostResult } from "@/app/_lib/social/posts";
import { appPostDeps } from "@/app/_lib/social/posts-wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { isPostingMode } from "@/lib/social/posting-mode";
import { wallClockToInstant } from "@/lib/social/zoned-time";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * The owner's post composer (issue #180). "use server": form posts. The
 * tenant is the signed-in session's, never a form field; the post id from
 * the form is looked up under that tenant only. Every act refuses while
 * SOCIAL_POSTING_LIVE is off, except turning posting off and choosing
 * approve-first (the INV-5 rule).
 */

const BASE = "/account/social/posts";

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

function back(result: OwnerPostResult, postId?: string): string {
  const q = new URLSearchParams({ posts: result.code });
  if (!result.ok && result.violations?.length) q.set("why", result.violations.join(","));
  return `${BASE}?${q.toString()}${postId ? `#post-${postId}` : ""}`;
}

export async function postAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!socialOn(session.slug)) redirect(to("/account"));
  const op = field(formData, "op");
  const postId = field(formData, "id");
  const deps = appPostDeps();
  const who = { postId, userId: session.accountId };
  let result: OwnerPostResult;
  try {
    const photo = field(formData, "photo") || null;
    const text = field(formData, "text");
    if (op === "skip") result = await ownerSkipPost(session.slug, who, deps);
    else if (op === "retry") result = await ownerRetryPost(session.slug, who, deps, RETRYABLE_FAILURES);
    else if (op === "save" || op === "approve" || op === "schedule") {
      // The form's text and photo are what the owner sees, so they are saved before an approval.
      const current = await deps.posts?.get(session.slug, postId);
      result = current && (current.text !== text.trim() || current.photoMediaId !== photo) ? await ownerEditPost(session.slug, { ...who, text, photoMediaId: photo }, deps) : { ok: true, code: "saved" };
      if (result.ok && op !== "save") {
        let scheduledFor: Date | null = null;
        if (op === "schedule") {
          const prospect = await loadProspect(session.slug);
          scheduledFor = wallClockToInstant(field(formData, "at"), ownerTimeZone(prospect?.facts.region));
          if (!scheduledFor) result = { ok: false, code: "schedule" };
        }
        if (result.ok) result = await ownerApprovePost(session.slug, { ...who, scheduledFor }, deps);
      }
    } else result = { ok: false, code: "invalid" };
  } catch {
    result = { ok: false, code: "failed" };
  }
  redirect(to(back(result, postId)));
}

export async function modeAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  const mode = field(formData, "mode");
  let code = "failed";
  try {
    if (!isPostingMode(mode)) code = "invalid";
    else {
      const out = await setPostingMode(session.slug, { mode, by: { id: session.accountId, kind: "owner" } }, appPostDeps());
      code = out.ok ? "mode_saved" : out.code;
    }
  } catch {
    code = "failed";
  }
  redirect(to(socialOn(session.slug) ? `${BASE}?posts=${code}#mode` : "/account"));
}

export async function allowPostingAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!socialOn(session.slug)) redirect(to("/account"));
  let result: OwnerPostResult;
  try {
    result = await ownerAllowPosting(session.slug, { userId: session.accountId, agreed: formData.get("agree") === "yes" }, appPostDeps());
  } catch {
    result = { ok: false, code: "failed" };
  }
  redirect(to(`${BASE}?posts=${result.code}#consent`));
}

export async function stopPostingAction(): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  let result: OwnerPostResult;
  try {
    result = await ownerStopPosting(session.slug, { userId: session.accountId }, appPostDeps());
  } catch {
    result = { ok: false, code: "failed" };
  }
  if (socialOn(session.slug)) redirect(to(`${BASE}?posts=${result.code}#consent`));
  // Switch off: a turn-off that did not land stays on the page, to be pressed again.
  redirect(to(!result.ok && (await holdsPostsGrant(session.slug, appPostDeps()).catch(() => true)) ? `${BASE}?posts=failed` : "/account"));
}
