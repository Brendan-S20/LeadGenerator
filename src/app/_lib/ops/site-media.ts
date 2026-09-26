import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import {
  MediaPath,
  resolveServableVariant,
  type MediaServeDeps,
  type OwnerServeDeps,
  type ServableVariant,
} from "@/app/_lib/media/serve";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";

/**
 * The read side of the operator's back-office media serve,
 * `/ops/prospects/<slug>/site-media/<media id>/<W>.<fmt>`. Sprint 2026-09-26-v.
 *
 * The stored site the operator views on the control host (`site-view.ts`)
 * carries `/_media/<id>/<W>.<fmt>` image URLs, and the middleware refuses
 * `/_media` on the control host by construction. So the back-office view
 * rewrites those to this route, and this module decides what it may serve;
 * the route itself only gates on the operator session and sets headers.
 *
 * Read only, and tenant scoped, by construction. It reuses the tenant-host
 * serve's own `resolveServableVariant` (`src/app/_lib/media/serve.ts`), which
 * reads only the slug's rows (`stockMedia.listBySlug(slug)`,
 * `ownerMedia.getById(slug, id)`), applies the same approval and live-grant
 * and P3 checks, and magic-byte checks the bytes before returning them. This
 * module never writes and never generates. It differs from the tenant-host
 * route in one thing only: the gate. There the preview share cookie admits a
 * visitor; here the operator session does, checked by the route before this
 * runs. The bytes and the rules are identical.
 *
 * The stores are wired exactly as the tenant-host serve wires them: the stock
 * library and tenant stock rows plus the private `stock-photos` bucket, and
 * owner rows plus the private `owner-photos` bucket, resolved from
 * `DATA_BACKEND`. Files mode has no stock library (database only), so only
 * owner photos can serve there, and only when the dev owner store is wired.
 * The supabase stores load on first use, never at module load, so a build or a
 * files-mode process never needs the service-role configuration.
 */

/** The same slug rule the site view applies, checked before any store read. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

let installed: MediaServeDeps | null = null;

/**
 * Test hook: the tables and bytes stores the back-office serve reads, or
 * `null` to go back to the backend's. Never called from app code.
 */
export function setOpsSiteMediaDepsForTests(deps: MediaServeDeps | null): void {
  installed = deps;
}

/** This process's serve deps, or `null` when nothing serviceable is wired. */
async function opsSiteMediaDeps(backend: DataBackend = selectDataBackend()): Promise<MediaServeDeps | null> {
  if (installed) return installed;
  const { ownerBytesFor, photoTablesFor } = await import("@/app/_lib/photos/wiring");

  if (backend === "files") {
    // No stock library in files mode; owner photos only, and only when the dev
    // owner store is wired (`ownerBytesFor` throws otherwise, same as serve.ts).
    try {
      return { owner: { tables: photoTablesFor("files"), bytes: ownerBytesFor("files") } };
    } catch {
      return null;
    }
  }

  const { supabaseStockBytesStore } = await import("@/lib/providers/storage/supabase");
  const owner: OwnerServeDeps = { tables: photoTablesFor("postgres"), bytes: ownerBytesFor("postgres") };
  return { tables: stockTablesFrom(storeDb()), bytes: supabaseStockBytesStore(), owner };
}

/**
 * The variant this slug may serve for this path, or why not. The route turns
 * `unavailable` into a 503, `not_found` into the 404, and `ok` into the bytes.
 * Never throws: a store failure is `unavailable`.
 */
export async function resolveOpsSiteMedia(
  slug: string,
  segments: { mediaId?: unknown; file?: unknown },
): Promise<ServableVariant> {
  if (typeof slug !== "string" || !SLUG.test(slug)) return { kind: "not_found" };

  const parsed = MediaPath.safeParse({ mediaId: segments.mediaId, file: segments.file });
  if (!parsed.success) return { kind: "not_found" };

  let deps: MediaServeDeps | null;
  try {
    deps = await opsSiteMediaDeps();
  } catch {
    return { kind: "unavailable" };
  }
  if (!deps) return { kind: "not_found" };

  try {
    return await resolveServableVariant(slug, parsed.data, deps);
  } catch {
    return { kind: "unavailable" };
  }
}
