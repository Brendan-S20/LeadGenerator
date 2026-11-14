import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { randomUUID } from "node:crypto";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { mintPhotoLinkToken, PHOTO_LINK_MAX_PHOTOS, photoLinkExpiry } from "./token";
import type { PhotoTables } from "./tables";

/**
 * Minting an owner photo link. ADR-0019 decision 1.
 *
 * A link is minted only for a claimed tenant: one with an account attached
 * and a subscription that is claimed, active or past due. A photo ask to an
 * unclaimed prospect would be a cold message asking a stranger for a
 * copyright licence, so the refusal is structural here, not a note in a
 * runbook. A canceled tenant is refused too: nothing is being built for
 * them, and the permission's use would have nowhere to go.
 *
 * The mint stores only the token's SHA-256, a 14-day expiry and the 24-photo
 * cap, and supersedes every older open link for the tenant in the same call
 * (0012 holds one open link per tenant). The plaintext token comes back to
 * the caller exactly once, in the result, for the CLI to print.
 */

export interface TenantFacts {
  /** Whether a tenant (files: a prospect record) exists for the slug. */
  exists(slug: string): Promise<boolean>;
  subscription(slug: string): Promise<{ state: SubscriptionState; accountId: string | null }>;
  /** The recorded industry pack id, or null. */
  pack(slug: string): Promise<string | null>;
  /** The display name the page and the alt text use, or null. */
  businessName(slug: string): Promise<string | null>;
}

export interface MintDeps {
  readonly tables: PhotoTables;
  readonly tenant: TenantFacts;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly random?: (size: number) => Uint8Array;
}

export type MintOutcome =
  | {
      readonly kind: "minted";
      /** Print once. Never log, never store. */
      readonly token: string;
      readonly requestId: string;
      readonly expiresAt: string;
      readonly maxPhotos: number;
      readonly superseded: number;
    }
  | { readonly kind: "unknown_tenant" }
  | { readonly kind: "unclaimed" }
  | { readonly kind: "canceled" }
  | { readonly kind: "no_pack" };

const CLAIMED_STATES: ReadonlySet<SubscriptionState> = new Set(["claimed", "active", "past_due"]);

export function isPackId(value: string): value is PackId {
  return (PACK_IDS as readonly string[]).includes(value);
}

export type MintRefusal = Exclude<MintOutcome, { readonly kind: "minted" }>["kind"];

/**
 * The mint's own tenant refusals, read-only: why `mintPhotoLink` would refuse
 * this slug, or the claimed account id and pack it would mint with. The ops
 * Send photo link confirm page (issue #219) shows the refusal before anything
 * is written; the mint runs the same function, so the two never disagree.
 */
export async function mintEligibility(
  slug: string,
  tenant: TenantFacts,
): Promise<{ readonly kind: MintRefusal } | { readonly kind: "eligible"; readonly accountId: string; readonly pack: PackId }> {
  if (!(await tenant.exists(slug))) return { kind: "unknown_tenant" };

  const sub = await tenant.subscription(slug);
  if (sub.accountId === null || sub.state === "none") return { kind: "unclaimed" };
  if (sub.state === "canceled") return { kind: "canceled" };
  if (!CLAIMED_STATES.has(sub.state)) return { kind: "unclaimed" };

  const pack = await tenant.pack(slug);
  if (pack === null || !isPackId(pack)) return { kind: "no_pack" };
  return { kind: "eligible", accountId: sub.accountId, pack };
}

export async function mintPhotoLink(slug: string, deps: MintDeps): Promise<MintOutcome> {
  // SG1: nobody owns a made-up sample, so nobody gets a photo link for one.
  refuseSampleTenant(slug, "photo_link");
  const eligibility = await mintEligibility(slug, deps.tenant);
  if (eligibility.kind !== "eligible") return { kind: eligibility.kind };
  const { accountId, pack } = eligibility;

  const now = (deps.now ?? (() => new Date()))();
  const minted = mintPhotoLinkToken(deps.random);
  const { request, superseded } = await deps.tables.photoRequests.mint(slug, {
    id: (deps.newId ?? randomUUID)(),
    pack,
    accountId,
    tokenSha256: minted.sha256,
    createdAt: now.toISOString(),
    expiresAt: photoLinkExpiry(now).toISOString(),
    maxPhotos: PHOTO_LINK_MAX_PHOTOS,
  });

  return {
    kind: "minted",
    token: minted.token,
    requestId: request.id,
    expiresAt: request.expiresAt,
    maxPhotos: request.maxPhotos,
    superseded,
  };
}
