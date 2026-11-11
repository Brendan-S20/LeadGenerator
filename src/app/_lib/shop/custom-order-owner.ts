import type { CustomOrderFileMeta, CustomOrderFileStore } from "@/lib/providers/db/custom-order-files";
import { isFileId } from "@/lib/providers/db/custom-order-files";
import { appCustomOrderFileStore } from "./custom-order-wiring";

/**
 * Issue #178: the owner's side of the artwork files. Every function takes the
 * signed-in owner's slug, from the session and nowhere else, and reads only
 * that tenant's files: another tenant's file id reads as not found.
 *
 * The owner's list gets each request's files without their bytes; the bytes
 * are read only by `/account/requests/file/<id>`, one file at a time, served
 * as a download (never rendered in the account page), with `nosniff` and a
 * sandbox policy, so a hostile PDF or image cannot act as the control host.
 *
 * Ops reads none of this: /ops keeps its counts-only view of requests
 * (INV-27, LF7). The table is service role only (0061).
 */

export type FilesByLead = Readonly<Record<string, readonly CustomOrderFileMeta[]>>;

/** This tenant's files grouped by request id, or null when no store is wired (the list then shows no file links). */
export async function ownerFilesByLead(slug: string, store: CustomOrderFileStore | null = appCustomOrderFileStore()): Promise<FilesByLead | null> {
  if (store === null) return null;
  const out: Record<string, CustomOrderFileMeta[]> = {};
  for (const f of await store.listForTenant(slug)) (out[f.leadId] ??= []).push(f);
  return out;
}

/** The download link for one file on the owner's account page. */
export const ownerFileHref = (id: string) => `/account/requests/file/${id}`;

const NOT_FOUND_HEADERS = { "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" } as const;

/** `filename*` per RFC 6266, plus an ASCII fallback with nothing a header could break on. */
function disposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\;]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * The response for one file, for the signed-in owner of `slug`. 404 when there
 * is no session slug, the list is not visible, no store is wired, the id is not
 * a file id, or the file is not this tenant's.
 */
export async function ownerFileResponse(
  slug: string | null,
  id: string,
  deps: { visible(slug: string): Promise<boolean>; store: CustomOrderFileStore | null },
): Promise<Response> {
  const notFound = () => new Response("Not found", { status: 404, headers: NOT_FOUND_HEADERS });
  if (slug === null || deps.store === null || !isFileId(id)) return notFound();
  if (!(await deps.visible(slug))) return notFound();
  const file = await deps.store.readFile(slug, id);
  if (file === null) return notFound();
  return new Response(Buffer.from(file.bytes), {
    status: 200,
    headers: {
      "content-type": file.contentType,
      "content-length": String(file.byteSize),
      "content-disposition": disposition(file.filename),
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
