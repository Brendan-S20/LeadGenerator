import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "./consent";
import type { GbpStore } from "./store";
import { gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Turns off one of the two connect permissions (issue #64) without
 * disconnecting: it revokes that class's grant and nothing else. No plan check,
 * so an owner on any plan can take a permission back, and no call to Google.
 *
 * What the revoke stops: `profile_info`, every later profile write
 * (`sync.ts` and `withConsent` read the live grant); `site_reviews`, the review
 * sync (`sync.ts`) and the reviews on the site (`live-proof.ts`).
 */

export type PermissionOffOutcome = "off" | "disabled" | "unavailable";

export const isConnectClass = (value: string): value is GbpConnectClass => (GBP_CONNECT_CLASSES as readonly string[]).includes(value);

/** `slug` is the signed-in session's tenant. `permission` is untrusted form input. */
export async function turnOffPermission(
  slug: string,
  permission: string,
  deps: { enabled?: boolean; store: GbpStore | null; now?: () => Date },
): Promise<PermissionOffOutcome> {
  if (!(deps.enabled ?? gbpOn(slug))) return "disabled";
  if (!isConnectClass(permission) || !deps.store) return "unavailable";
  await deps.store.revokeGrants(slug, [permission], deps.now?.() ?? new Date());
  return "off";
}
