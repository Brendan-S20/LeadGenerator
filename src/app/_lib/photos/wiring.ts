import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { filesPhotoTables } from "./files";
import type { TenantFacts } from "./link";
import { fakeOwnerBytesStore, supabaseOwnerBytesStore, type FakeOwnerBytesStore } from "@/lib/providers/storage";
import { OwnerStorageNotWiredError, photoTablesFrom, type OwnerBytesStore, type PhotoTables } from "./tables";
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

export function photoTablesFor(backend: DataBackend = selectDataBackend()): PhotoTables {
  if (backend === "postgres") return photoTablesFrom(storeDb());
  return filesPhotoTables(async (slug) => (await loadProspect(slug))?.facts.tenantId ?? null);
}

let devFake: FakeOwnerBytesStore | null = null;

export function ownerBytesFor(
  backend: DataBackend = selectDataBackend(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): OwnerBytesStore {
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
