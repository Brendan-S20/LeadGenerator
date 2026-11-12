import { z } from "zod";
import { CUSTOM_ORDER_FILE_TYPES, type CustomOrderFileType } from "@/lib/schemas/custom-order";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import {
  SITE_LEAD_FILES_TABLE,
  fileRows,
  isFileId,
  validFiles,
  type CustomOrderFile,
  type CustomOrderFileMeta,
  type CustomOrderFileStore,
} from "./custom-order-files";
import { DbError, fromPostgrest } from "./errors";

/**
 * `CustomOrderFileStore` over migration 0063 (issue #178, ADR-0059). Service
 * role only: 0063 grants nothing to anon or authenticated. Every query is
 * filtered by the tenant id resolved from the slug (ADR-0017), and 0063's
 * composite foreign key holds the same line in the schema: a file row can
 * only name a request of its own tenant.
 *
 * The bytes travel as PostgREST's bytea text form, `\x` and hex. A file is at
 * most 3 MB, so a request's insert body is at most about 24 MB of hex; the
 * list never selects `data`, only the one-file read does.
 *
 * One insert for all of a request's files: PostgREST runs a bulk insert as one
 * statement, so the files land together or not at all.
 *
 * Not wired while 0063 is unapplied (`src/app/_lib/shop/custom-order-wiring.ts`).
 */

const META_COLS = "id, lead_id, position, filename, content_type, byte_size, sha256";
const IdRow = z.object({ id: z.string() });
const FileType = z.string().refine((s): s is CustomOrderFileType => Object.prototype.hasOwnProperty.call(CUSTOM_ORDER_FILE_TYPES, s), "content type");
const MetaRaw = z.object({
  id: z.string(),
  lead_id: z.string(),
  position: z.number().int().min(0),
  filename: z.string(),
  content_type: FileType,
  byte_size: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const FileRaw = MetaRaw.extend({ data: z.string().regex(/^\\x(?:[0-9a-f]{2})*$/i) });

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export const toByteaHex = (bytes: Uint8Array): string => `\\x${Buffer.from(bytes).toString("hex")}`;
export const fromByteaHex = (text: string): Uint8Array => new Uint8Array(Buffer.from(text.slice(2), "hex"));

export interface PostgresCustomOrderFilesOptions extends DbClientOptions {
  readonly client?: DbClient;
}

export function postgresCustomOrderFileStore(options: PostgresCustomOrderFilesOptions = {}): CustomOrderFileStore {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${parsed.error.issues[0]?.path.join(".") || "(root)"}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string | null> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    return data === null || data === undefined ? null : parse(op, IdRow, data).id;
  }

  const toMeta = (raw: z.infer<typeof MetaRaw>): CustomOrderFileMeta => ({
    id: raw.id,
    leadId: raw.lead_id,
    position: raw.position,
    filename: raw.filename,
    contentType: raw.content_type as CustomOrderFileType,
    byteSize: raw.byte_size,
    sha256: raw.sha256,
  });

  return {
    async insertFiles(slug, leadId, files) {
      const op = "siteLeadFiles.insertFiles";
      const valid = validFiles(op, leadId, files);
      const tenant = await tenantId(op, slug);
      if (tenant === null) throw new DbError("invalid_request", op, {}, "Not a valid file at leadId.");
      const rows = fileRows(leadId, valid).map((f) => ({
        id: f.id,
        tenant_id: tenant,
        lead_id: f.leadId,
        position: f.position,
        filename: f.filename,
        content_type: f.contentType,
        byte_size: f.byteSize,
        sha256: f.sha256,
        data: toByteaHex(f.bytes),
      }));
      // A foreign key miss (another tenant's request, or one deleted meanwhile) is 23503: refused, nothing stored.
      await exec(op, client.from(SITE_LEAD_FILES_TABLE).insert(rows));
    },
    async listForTenant(slug) {
      const op = "siteLeadFiles.listForTenant";
      const tenant = await tenantId(op, slug);
      if (tenant === null) return [];
      const { data } = await exec(op, client.from(SITE_LEAD_FILES_TABLE).select(META_COLS).eq("tenant_id", tenant).order("lead_id").order("position").limit(5_000));
      return parse(op, z.array(MetaRaw), data ?? []).map(toMeta);
    },
    async readFile(slug, fileId): Promise<CustomOrderFile | null> {
      const op = "siteLeadFiles.readFile";
      if (!isFileId(fileId)) return null;
      const tenant = await tenantId(op, slug);
      if (tenant === null) return null;
      const { data } = await exec(op, client.from(SITE_LEAD_FILES_TABLE).select(`${META_COLS}, data`).eq("tenant_id", tenant).eq("id", fileId).maybeSingle());
      if (data === null || data === undefined) return null;
      const raw = parse(op, FileRaw, data);
      const bytes = fromByteaHex(raw.data);
      if (bytes.byteLength !== raw.byte_size) throw new DbError("malformed_response", op, {}, "Unexpected shape at data.");
      return { ...toMeta(raw), bytes };
    },
  };
}
