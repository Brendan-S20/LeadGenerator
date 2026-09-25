import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadPhotoStateFile } from "@/app/_lib/photos/files";
import { stateOwnerMediaOpsReads, type OwnerMediaOpsReads, type OwnerUploadOpsRow } from "./uploads-reads";

/**
 * Pending owner photos, as `/ops/uploads` shows them. ADR-0019 decision 6,
 * INV-28 clause 5.
 *
 * A reader, and only that. Review is not built in slice A: approval and
 * rejection arrive as a CLI in slice B (`reviewed_by operator_cli`), never a
 * control here, because INV-28 keeps sign-in and sign-out the only writes
 * under `/ops`. The one owner-photo write an operator has today is the
 * takedown, `npm run photo-link -- <slug> --withdraw`, also a CLI.
 *
 * No thumbnails. The only gated image route (`/_media`) serves stock
 * variants on tenant hosts behind the preview cookie, and it does not fit an
 * operator on the control host looking at pending masters, so thumbnails
 * wait for slice B's serving path. Metadata only: slot, size, when.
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
  const backend = deps.backend ?? selectDataBackend();
  const reads = deps.reads ?? resolveReads(backend);
  if (!reads) return { state: "not_wired" };

  const rows = await reads.listForOps({ reviewStatus: "pending" });
  const bySlug = new Map<string, OwnerUploadOpsRow[]>();
  for (const row of rows) bySlug.set(row.slug, [...(bySlug.get(row.slug) ?? []), row]);
  const tenants = [...bySlug.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([slug, photos]) => ({ slug, photos }));
  return { state: "ready", backend, total: rows.length, tenants };
}
