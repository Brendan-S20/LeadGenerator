import { randomUUID } from "node:crypto";
import type { OwnerGalleryTable, OwnerMediaRow, OwnerReviewStatus, SitePhotoGrantRow } from "@/lib/providers/db/types";
import { fakeOwnerGallery } from "@/lib/providers/db/owner-gallery-fake";
import type { GalleryPhotoTables } from "./store";

/**
 * Tests and the screenshot script only: one tenant's owner photos and grants
 * in memory, behind the read surface the gallery uses, and a gallery store
 * keyed by slug. Never imported by app code.
 */

export interface GalleryWorld {
  readonly tables: GalleryPhotoTables;
  readonly store: OwnerGalleryTable;
  /** Adds an owner photo for `slot` (a pack slot id), approved under a live grant unless told otherwise. */
  photo(slug: string, slot: string, opts?: { width?: number; height?: number; status?: OwnerReviewStatus }): string;
  withdraw(mediaId: string): void;
  revoke(mediaId: string): void;
}

export function galleryWorld(): GalleryWorld {
  const media = new Map<string, OwnerMediaRow & { reviewStatus: OwnerReviewStatus }>();
  const grants = new Map<string, SitePhotoGrantRow>();
  const tenantIds = new Map<string, string>();
  const tenantOf = (slug: string) => {
    if (!tenantIds.has(slug)) tenantIds.set(slug, randomUUID());
    return tenantIds.get(slug)!;
  };
  let n = 0;

  const tables: GalleryPhotoTables = {
    ownerMedia: {
      async getById(slug, id) {
        const row = media.get(id);
        return row && row.slug === slug ? { ...row } : null;
      },
    },
    sitePhotoGrants: {
      async getById(slug, id) {
        const grant = grants.get(id);
        return grant && grant.slug === slug ? { ...grant } : null;
      },
    },
    ownerReview: {
      async listByStatus(slug, status) {
        return [...media.values()].filter((r) => r.slug === slug && r.reviewStatus === status).map((r) => ({ ...r }));
      },
    },
  };

  return {
    tables,
    store: fakeOwnerGallery({ tenantOrThrow: (_op, slug) => ({ id: slug }), tenantBySlug: (slug) => ({ id: slug }), slugOf: (id) => id }).ownerGallery,
    photo(slug, slot, opts = {}) {
      const id = randomUUID();
      const grantId = randomUUID();
      const at = new Date(Date.UTC(2026, 9, 1, 12, 0, n++)).toISOString();
      grants.set(grantId, {
        id: grantId,
        tenantId: tenantOf(slug),
        slug,
        class: "site_photos",
        method: "photo_link",
        grantedBy: `photo_link:${grantId} account:acct_test`,
        grantedAt: at,
        evidence: "test grant",
        revokedAt: null,
      });
      media.set(id, {
        id,
        tenantId: tenantOf(slug),
        slug,
        slot,
        storagePath: `owner-photos/${tenantOf(slug)}/${id}/master.jpg`,
        altText: "Test job photo",
        license: "owner_upload",
        reviewStatus: opts.status ?? "approved",
        reviewedAt: at,
        reviewedBy: "Brendan",
        consentGrantId: grantId,
        photoRequestId: randomUUID(),
        width: opts.width ?? 2000,
        height: opts.height ?? 1500,
        bytes: 400_000,
        contentSha256: id.replace(/-/g, "").padEnd(64, "0"),
        clientUploadId: null,
        createdAt: at,
      });
      return id;
    },
    withdraw(mediaId) {
      const row = media.get(mediaId);
      if (row) media.set(mediaId, { ...row, reviewStatus: "withdrawn" });
    },
    revoke(mediaId) {
      const row = media.get(mediaId);
      const grant = row ? grants.get(row.consentGrantId) : undefined;
      if (grant) grants.set(grant.id, { ...grant, revokedAt: new Date().toISOString() });
    },
  };
}
