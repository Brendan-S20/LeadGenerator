import { createHash, randomUUID } from "node:crypto";
import {
  CUSTOM_ORDER_FILENAME_MAX,
  CUSTOM_ORDER_FILE_TYPES,
  CUSTOM_ORDER_MAX_FILE_BYTES,
  CUSTOM_ORDER_MAX_FILES,
  type CustomOrderFileType,
} from "@/lib/schemas/custom-order";
import { DbError } from "./errors";

/**
 * Issue #178: the artwork files a custom order request carries, in
 * `site_lead_files` (migration 0061, ADR-0059). One row per file, the bytes
 * in the row, tenant-keyed, and a composite foreign key to its `site_leads`
 * row with ON DELETE CASCADE. So every way a request is deleted (the owner's
 * delete, a requester's deletion, the 180 day or 30 days after the end purge
 * of ADR-0028 and ADR-0036) deletes its files in the same statement, and no
 * file can outlive its request or sit under another tenant's request.
 *
 * Who reads: the tenant owner, through their own signed-in account
 * (`/account/requests/file/<id>`), every read keyed by the session's slug.
 * The table has RLS on and no policy; only service_role may select, insert
 * and delete, and nobody may update.
 *
 * The rules here are the ones both implementations apply before anything is
 * written; 0061's CHECKs are the backstop. Every refusal names at most a
 * field, never a value.
 */

export const SITE_LEAD_FILES_TABLE = "site_lead_files";

/** One file as the endpoint hands it over, after its type was proven from its bytes. */
export interface CustomOrderFileInput {
  readonly filename: string;
  readonly contentType: CustomOrderFileType;
  readonly bytes: Uint8Array;
}

/** One file as the owner's list sees it: everything but the bytes. */
export interface CustomOrderFileMeta {
  readonly id: string;
  readonly leadId: string;
  /** 0 to 3, the order the buyer picked them in. */
  readonly position: number;
  readonly filename: string;
  readonly contentType: CustomOrderFileType;
  readonly byteSize: number;
  readonly sha256: string;
}

export interface CustomOrderFile extends CustomOrderFileMeta {
  readonly bytes: Uint8Array;
}

export interface CustomOrderFileStore {
  /**
   * Stores the files of one request of this tenant, in order. Refuses (throws)
   * when the request is not this tenant's, or on a file the rules refuse;
   * nothing is stored then.
   */
  insertFiles(slug: string, leadId: string, files: readonly CustomOrderFileInput[]): Promise<void>;
  /** Every file of this tenant's requests, without the bytes, for the owner's list. */
  listForTenant(slug: string): Promise<CustomOrderFileMeta[]>;
  /** One file of this tenant, with its bytes, or null when the id is not this tenant's. */
  readFile(slug: string, fileId: string): Promise<CustomOrderFile | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isFileId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A file name 0061 accepts: 1 to 120 characters, no control character, no path separator. */
export function validStoredFilename(name: unknown): name is string {
  return (
    typeof name === "string" &&
    [...name].length >= 1 &&
    [...name].length <= CUSTOM_ORDER_FILENAME_MAX &&
    name.trim() === name &&
    !/[\u0000-\u001f\u007f\\/]/.test(name)
  );
}

/** The files, validated, or `invalid_request` naming the first field that fails. */
export function validFiles(op: string, leadId: unknown, files: unknown): readonly CustomOrderFileInput[] {
  const refuse = (field: string): never => {
    throw new DbError("invalid_request", op, {}, `Not a valid file at ${field}.`);
  };
  if (!isFileId(leadId)) refuse("leadId");
  if (!Array.isArray(files) || files.length < 1 || files.length > CUSTOM_ORDER_MAX_FILES) refuse("files");
  for (const [i, f] of (files as unknown[]).entries()) {
    const file = f as Partial<CustomOrderFileInput> | null;
    if (file === null || typeof file !== "object") refuse(`files.${i}`);
    if (!validStoredFilename(file!.filename)) refuse(`files.${i}.filename`);
    if (typeof file!.contentType !== "string" || !Object.prototype.hasOwnProperty.call(CUSTOM_ORDER_FILE_TYPES, file!.contentType)) refuse(`files.${i}.contentType`);
    if (!(file!.bytes instanceof Uint8Array) || file!.bytes.byteLength < 1 || file!.bytes.byteLength > CUSTOM_ORDER_MAX_FILE_BYTES) refuse(`files.${i}.bytes`);
  }
  return files as readonly CustomOrderFileInput[];
}

/** The row a file becomes, minus the tenant. Shared by both implementations. */
export function fileRows(leadId: string, files: readonly CustomOrderFileInput[]): CustomOrderFile[] {
  return files.map((f, position) => ({
    id: randomUUID(),
    leadId,
    position,
    filename: f.filename,
    contentType: f.contentType,
    byteSize: f.bytes.byteLength,
    sha256: sha256Hex(f.bytes),
    bytes: f.bytes,
  }));
}

const meta = ({ bytes: _bytes, ...rest }: CustomOrderFile): CustomOrderFileMeta => {
  void _bytes;
  return rest;
};

/**
 * The reference behavior and the test backing. Process-local; never
 * internet-facing. `leadOf` answers whether a request id is this tenant's
 * and still stored, which stands in for 0061's composite foreign key and its
 * cascade: a file whose request is gone is never listed or read, and the
 * next write drops it.
 */
export function memoryCustomOrderFileStore(leadOf: (slug: string, leadId: string) => boolean): CustomOrderFileStore & { count(): number } {
  let rows: (CustomOrderFile & { slug: string })[] = [];
  const live = () => {
    rows = rows.filter((r) => leadOf(r.slug, r.leadId));
    return rows;
  };
  return {
    async insertFiles(slug, leadId, files) {
      const valid = validFiles("siteLeadFiles.insertFiles", leadId, files);
      if (!leadOf(slug, leadId)) throw new DbError("invalid_request", "siteLeadFiles.insertFiles", {}, "Not a valid file at leadId.");
      if (live().some((r) => r.leadId === leadId)) throw new DbError("invalid_request", "siteLeadFiles.insertFiles", {}, "Not a valid file at leadId.");
      rows.push(...fileRows(leadId, valid).map((r) => ({ ...r, bytes: new Uint8Array(r.bytes), slug })));
    },
    async listForTenant(slug) {
      return live()
        .filter((r) => r.slug === slug)
        .map(({ slug: _s, ...r }) => meta(r))
        .sort((a, b) => (a.leadId === b.leadId ? a.position - b.position : a.leadId.localeCompare(b.leadId)));
    },
    async readFile(slug, fileId) {
      if (!isFileId(fileId)) return null;
      const r = live().find((x) => x.slug === slug && x.id === fileId);
      if (!r) return null;
      const { slug: _s, ...rest } = r;
      void _s;
      return { ...rest, bytes: new Uint8Array(rest.bytes) };
    },
    count: () => live().length,
  };
}
