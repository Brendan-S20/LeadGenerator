import { socialStatusOf, type SocialStatus, type SocialStore } from "@/lib/providers/db/social-connections";
import { socialOn } from "@/app/_lib/test-site/switch";

/**
 * What /account/social shows (issue #179). Reads the store only and never
 * calls Meta. With SOCIAL_POSTING_LIVE off it answers before reading
 * anything. The view carries names and a status word: no token, no Page id,
 * no Instagram account id.
 */

export interface SocialChoiceView {
  readonly id: string;
  readonly name: string;
  readonly igUsername: string | null;
}

export type OwnerSocialView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly status: SocialStatus;
      readonly facebook: { readonly name: string } | null;
      readonly instagram: { readonly username: string } | null;
      readonly since: Date | null;
      readonly choices: readonly SocialChoiceView[];
    };

export async function ownerSocialView(tenantSlug: string, deps: { readonly store: SocialStore | null; readonly enabled?: boolean; readonly now?: () => Date }): Promise<OwnerSocialView> {
  if (!(deps.enabled ?? socialOn(tenantSlug))) return { kind: "hidden" };
  if (!deps.store) return { kind: "unavailable" };
  const now = deps.now?.() ?? new Date();
  const row = await deps.store.forTenant(tenantSlug);
  const status = socialStatusOf(row);
  const live = row && status !== "disconnected" ? row : null;
  const choices = (await deps.store.choices(tenantSlug, now)).map((c) => ({ id: c.id, name: c.pageName, igUsername: c.igUsername }));
  return {
    kind: "ready",
    status,
    facebook: live ? { name: live.pageName } : null,
    instagram: live?.igUsername ? { username: live.igUsername } : null,
    since: !row ? null : status === "disconnected" ? row.disconnectedAt : status === "reconnect_needed" ? row.reconnectNeededAt : row.connectedAt,
    choices,
  };
}
