"use server";

import { redirect } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { removeBlogPost, saveBlogPost } from "@/app/_lib/blog/blog";
import { dayIn } from "@/app/_lib/site-offers/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { appPostDeps, appBlogStore } from "@/app/_lib/social/posts-wiring";
import { syncBlogDrafts } from "@/app/_lib/social/triggers";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * The owner's blog editor (issue #180). "use server": form posts. The tenant
 * is the session's. A new post gets a draft social post per connected
 * account; the trigger never fails the save.
 */

function to(path: string): Parameters<typeof redirect>[0] {
  return path as Parameters<typeof redirect>[0];
}

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

export async function saveBlogAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  if (!socialOn(session.slug)) redirect(to("/account"));
  const id = field(formData, "id") || null;
  let target: string;
  try {
    const deps = appPostDeps();
    const vertical = await loadProspectVertical(session.slug);
    const out = await saveBlogPost(
      session.slug,
      { id, title: field(formData, "title"), body: field(formData, "body"), photoMediaId: field(formData, "photo") || null, publishOn: field(formData, "publishOn") },
      session.accountId,
      { store: appBlogStore(), photoUsable: deps.photoUsable, ...(isPackId(vertical) ? { packId: vertical } : {}) },
    );
    if (out.ok && out.created) {
      const prospect = await loadProspect(session.slug);
      await syncBlogDrafts(session.slug, [out.post], dayIn(ownerTimeZone(prospect?.facts.region), new Date()), deps);
    }
    target = out.ok ? `/account/blog?blog=${out.created ? "created" : "saved"}` : `/account/blog${id ? `?edit=${encodeURIComponent(id)}&` : "?"}blog=${out.reason}`;
  } catch {
    target = "/account/blog?blog=unavailable";
  }
  redirect(to(target));
}

export async function removeBlogAction(formData: FormData): Promise<void> {
  const session = await currentSession();
  if (!session) redirect(to("/account?error=signed_out"));
  // Taking a post down is never behind the flag.
  let code = "not_found";
  try {
    code = (await removeBlogPost(session.slug, field(formData, "id"), { store: appBlogStore() })) ? "removed" : "not_found";
  } catch {
    code = "unavailable";
  }
  redirect(to(socialOn(session.slug) ? `/account/blog?blog=${code}` : "/account"));
}
