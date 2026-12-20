import { tenantSiteUrl } from "@/app/_lib/directory/profile";
import { liveDomainOf } from "@/app/_lib/domains/display";
import { readTenantDomain, type DomainDeps } from "@/app/_lib/domains/owner";
import { PREVIEW_STATE, publishStore, type PublishState } from "@/app/_lib/publish/store";
import { resolveCustomDomain } from "@/lib/domains/resolve";
import { isPublicTenant } from "@/lib/domains/published";

/**
 * The one answer to "what website link goes on this tenant's Google profile"
 * (issue #64). The /account panel, the approve step and the drift check all
 * call it, so the link the owner approved is the link that is sent.
 *
 * - The tenant's connected, verified custom domain, when it is live with SSL
 *   and the edge resolver serves this tenant on it (`liveDomainOf`).
 * - Otherwise the published CustomerReady address, `https://<slug>.<root>/`,
 *   only while the publish record says live with a published date and the same
 *   servability rule the middleware uses says the host serves with no token.
 * - Never a preview or share-token link. A domain row that is not live yet
 *   (pending, unverified, no certificate, or the resolver says it does not
 *   serve this tenant) falls through to the published CustomerReady address,
 *   with the same isPublic check.
 * - Any read error (a throwing resolver included), an unpublished site or an
 *   unreadable record gives null.
 *   Null means no website link is planned. Never a guess.
 *
 * Reads only. The plan id hashes the patch, so a link that changes between the
 * owner's view and the approval is a different plan and the old approval does
 * not go through.
 */

export interface WebsiteLinkDeps {
  readonly publishState?: (slug: string) => Promise<PublishState>;
  readonly domain?: DomainDeps;
  readonly resolve?: (domain: string) => Promise<string | null>;
  readonly isPublic?: (slug: string) => Promise<boolean>;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export async function profileWebsiteLink(slug: string, deps: WebsiteLinkDeps = {}): Promise<string | null> {
  try {
    if (!SLUG.test(slug)) return null;
    const state = await (deps.publishState ?? ((s: string) => publishStore().state(s)))(slug).catch(() => PREVIEW_STATE);
    if (!(state.status === "live" && state.publishedAt !== null)) return null;

    const row = await readTenantDomain(slug, { ...deps.domain, publishState: async () => state });
    if (row !== "unsupported" && row !== null) {
      let serving = false;
      if (row.status === "verified" && row.ssl === "issued") {
        serving = (await (deps.resolve ?? ((d: string) => resolveCustomDomain(d)))(row.domain)) === slug;
      }
      const live = liveDomainOf({ kind: "connected", row, serving });
      if (live) return `https://${live}/`;
    }

    if (!(await (deps.isPublic ?? ((s: string) => isPublicTenant(s)))(slug))) return null;
    const root = (deps.env ?? process.env).TENANT_ROOT_DOMAIN?.trim().toLowerCase() || "customerready.app";
    // The same builder the post-publish live-URL check (#551) reads, so the two cannot drift apart.
    return tenantSiteUrl(slug, root);
  } catch {
    return null;
  }
}
