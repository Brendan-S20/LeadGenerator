import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadPhotoStateFile } from "@/app/_lib/photos/files";
import { stateOwnerMediaOpsReads, type OwnerMediaOpsReads, type OwnerUploadOpsRow } from "./uploads-reads";
import type { OwnerReviewStatus } from "@/lib/providers/db/types";

/**
 * Owner photos by review status, as `/ops/uploads` shows them. ADR-0019
 * decision 6, INV-28 clause 5.
 *
 * A reader, and only that. Approval, rejection and the takedown are CLI
 * verbs (`npm run photo-link -- <slug> --approve|--reject|--withdraw`), never
 * a control here, because INV-28 keeps sign-in and sign-out the only writes
 * under `/ops`. Thumbnails come from their own gated route
 * (`/ops/uploads/<slug>/<media id>`), which checks the operator session
 * itself; this loader reads rows, never bytes.
 */

export interface UploadsTenantView {
  readonly slug: string;
  readonly photos: readonly OwnerUploadOpsRow[];
}

export type PendingUploadsView =
  | { readonly state: "not_wired" }
  | { readonly state: "ready"; readonly backend: DataBackend; readonly total: number; readonly tenants: readonly UploadsTenantView[] };

export interface UploadsLoaderDeps {
  readonly backend?: DataBackend;
  readonly reads?: OwnerMediaOpsReads;
}

function resolveReads(backend: DataBackend): OwnerMediaOpsReads | null {
  if (backend === "files") return stateOwnerMediaOpsReads(() => loadPhotoStateFile());
  const table = (storeDb() as unknown as { ownerMedia?: Partial<OwnerMediaOpsReads> }).ownerMedia;
  return table && typeof table.listForOps === "function" ? (table as OwnerMediaOpsReads) : null;
}

export async function loadPendingUploadsForOps(deps: UploadsLoaderDeps = {}): Promise<PendingUploadsView> {
  return loadUploadsForOps("pending", deps);
}

/** Every tenant's owner photos in one review status, grouped by slug. */
export async function loadUploadsForOps(reviewStatus: OwnerReviewStatus, deps: UploadsLoaderDeps = {}): Promise<PendingUploadsView> {
  const backend = deps.backend ?? selectDataBackend();
  const reads = deps.reads ?? resolveReads(backend);
  if (!reads) return { state: "not_wired" };

  const rows = await reads.listForOps({ reviewStatus });
  const bySlug = new Map<string, OwnerUploadOpsRow[]>();
  for (const row of rows) bySlug.set(row.slug, [...(bySlug.get(row.slug) ?? []), row]);
  const tenants = [...bySlug.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([slug, photos]) => ({ slug, photos }));
  return { state: "ready", backend, total: rows.length, tenants };
}
