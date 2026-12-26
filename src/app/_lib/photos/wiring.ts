import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { findAccountById } from "@/app/_lib/accounts/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import {
  loadProspect,
  loadProspectVertical,
  promoteServedSite,
  readServedSite,
  recordPromoteFailure,
  type StoreRoots,
} from "@/app/_lib/sites/store";
import { ownerGalleryStore } from "@/app/_lib/owner-gallery/store";
import { livePublishSwap } from "@/app/_lib/publish/media-republish";
import { galleryShowingIds, galleryTakedowns, type GalleryLedgerReads } from "@/app/_lib/owner-gallery/takedown";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { transactionalPhotoEmailSender, watchedReplyTo } from "./email";
import { filesPhotoTables, filesReviewTables } from "./files";
import type { TenantFacts } from "./link";
import type { PromoteDeps } from "./promote";
import { reviewTablesFrom, type ReviewTables } from "./review-tables";
import { fakeOwnerBytesStore, supabaseOwnerBytesStore, type FakeOwnerBytesStore } from "@/lib/providers/storage";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import { OwnerStorageNotWiredError, photoTablesFrom, type PhotoTables } from "./tables";
import type { UploadDeps } from "./upload";

/**
 * Which tables and which bytes store the photo link uses, from `DATA_BACKEND`
 * (ADR-0017: one variable, no per-store override). Resolved per call, never
 * at import, so a build or a files-mode process never needs a key.
 *
 *   files     `data/photos/state.json` for rows; the tenant id is the
 *             prospect record's `facts.tenantId`. Bytes: the provider's
 *             keyless `fakeOwnerBytesStore`, one per process, and only when
 *             `NORTHLIGHT_OWNER_BYTES=memory` is set. Its masters die with
 *             the process while the files rows stay, so it is a local
 *             walkthrough aid and never implicit; unset, uploads refuse
 *             before any body is read.
 *   postgres  `photoTablesFrom(storeDb())`, the db provider's tables over
 *             0012. Bytes: the provider's live `supabaseOwnerBytesStore`
 *             over the private `owner-photos` bucket.
 */

export const OWNER_BYTES_ENV = "NORTHLIGHT_OWNER_BYTES";

export function storeTenantFacts(backend: DataBackend = selectDataBackend()): TenantFacts {
  return {
    async exists(slug) {
      if (backend === "postgres") return (await storeDb().tenants.getBySlug(slug)) !== null;
      return (await loadProspect(slug)) !== null;
    },
    async subscription(slug) {
      const record = await loadSubscription(slug);
      return { state: record.state, accountId: record.accountId };
    },
    async pack(slug) {
      return loadProspectVertical(slug);
    },
    async businessName(slug) {
      if (backend === "postgres") {
        const tenant = await storeDb().tenants.getBySlug(slug);
        if (tenant?.businessName) return tenant.businessName;
      }
      const prospect = await loadProspect(slug);
      return prospect?.facts.displayName ?? null;
    },
  };
}

/** Files mode's slug to tenant id: the prospect record's `facts.tenantId`. */
const filesTenantId = async (slug: string) => (await loadProspect(slug))?.facts.tenantId ?? null;

export function photoTablesFor(backend: DataBackend = selectDataBackend()): PhotoTables {
  if (backend === "postgres") return photoTablesFrom(storeDb());
  return filesPhotoTables(filesTenantId);
}

/**
 * The slice B review and site_photos action tables. Postgres:
 * `OwnerReviewNotWiredError` until the db provider carries them
 * (`./review-tables.ts`, the join point).
 */
export function reviewTablesFor(backend: DataBackend = selectDataBackend()): ReviewTables {
  if (backend === "postgres") return reviewTablesFrom(storeDb());
  return filesReviewTables(filesTenantId);
}

let devFake: FakeOwnerBytesStore | null = null;

export function ownerBytesFor(
  backend: DataBackend = selectDataBackend(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): ProviderOwnerBytesStore {
  if (backend === "postgres") return supabaseOwnerBytesStore();
  if (env[OWNER_BYTES_ENV] === "memory") {
    devFake ??= fakeOwnerBytesStore();
    return devFake;
  }
  throw new OwnerStorageNotWiredError();
}

/** Everything the `/u/<token>` handler needs, for this process's backend. */
export function photoLinkDeps(): UploadDeps {
  const backend = selectDataBackend();
  return {
    tables: photoTablesFor(backend),
    tenant: storeTenantFacts(backend),
    bytes: () => ownerBytesFor(backend),
  };
}

// ------------------------------------------------------------- slice B

/**
 * The claimed account's own address, where both owner photo emails go
 * (ADR-0019 decision 1: the account address, transactional, INV-8). Null
 * when the tenant has no account attached, or the account has no address.
 */
export async function accountAddress(slug: string): Promise<string | null> {
  const subscription = await loadSubscription(slug);
  if (subscription.accountId) {
    const account = await findAccountById(subscription.accountId);
    if (account?.email) return account.email;
  }
  return subscription.ownerEmail ?? null;
}

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

/**
 * The owner's link to his site for the photos-up email: the tenant host with
 * a share token, the same link the account page shows a signed-in owner
 * (ADR-0008). A link, never a photo. Throws when the preview secret is not
 * set, which the promote treats as "no email can be sent".
 */
export async function siteLinkFor(slug: string): Promise<string> {
  return `https://${slug}.${TENANT_ROOT}/?k=${await mintPreviewToken(slug)}`;
}

/**
 * Everything the promote needs, for this process's backend. `roots` is the
 * site store the promote reads and swaps (files mode only; the default is the
 * store's own): a first generation passes the roots it wrote to, so its
 * promote reads the version it just stored (GP4).
 */
const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

/**
 * The owner gallery reads the promote's step 1c and its email count use (G1,
 * issue #133), over the same tables, plan and record the gallery serve path
 * reads (`src/app/_lib/owner-gallery/serve.ts`).
 */
function galleryReadsFor(backend: DataBackend, roots?: StoreRoots): PromoteDeps["gallery"] {
  const reads = (): GalleryLedgerReads => ({
    store: ownerGalleryStore(),
    tables: photoTablesFor(backend),
    subscription: loadSubscription,
    record: async (slug) => {
      const [prospect, vertical] = await Promise.all([loadProspect(slug, roots), loadProspectVertical(slug, roots)]);
      if (!prospect) return null;
      return { facts: prospect.facts, ...(isPackId(vertical) ? { packId: vertical } : {}) };
    },
  });
  return {
    takedowns: (slug, served, logged) => galleryTakedowns(slug, served, logged, reads()),
    showing: (slug) => galleryShowingIds(slug, reads()),
  };
}

/**
 * The owner photo ids the gallery draws now, alone: for a read-only caller
 * (the withdraw confirm, issue #66) that must not build the promote's bytes
 * store or sender just to ask what is on the site.
 */
export function galleryShowingFor(backend: DataBackend = selectDataBackend(), roots?: StoreRoots): (slug: string) => Promise<ReadonlySet<string>> {
  return galleryReadsFor(backend, roots)!.showing;
}

export function promoteDepsFor(
  backend: DataBackend = selectDataBackend(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  roots?: StoreRoots,
): PromoteDeps {
  return {
    tables: photoTablesFor(backend),
    review: reviewTablesFor(backend),
    bytes: ownerBytesFor(backend, env),
    sites: {
      readServed: (slug) => readServedSite(slug, roots),
      promote: (slug, args) => promoteServedSite(slug, args, roots),
      recordFailure: (slug, failure) => recordPromoteFailure(slug, failure, roots),
    },
    prospect: (slug) => loadProspect(slug, roots),
    recipient: accountAddress,
    siteLink: siteLinkFor,
    email: transactionalPhotoEmailSender(),
    replyTo: watchedReplyTo(env),
    gallery: galleryReadsFor(backend, roots),
    livePublish: livePublishSwap(),
    ...(backend === "postgres"
      ? {
          stockMedia: async (slug: string) =>
            (await storeDb().stockMedia.listBySlug(slug)).map((m) => ({
              id: m.id,
              photographerName: m.photographerName,
              providerPageUrl: m.providerPageUrl,
              altText: m.altText,
            })),
        }
      : {}),
  };
}
