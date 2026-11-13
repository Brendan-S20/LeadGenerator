import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CUSTOM_ORDER_EXTRA_MAX_BYTES,
  CUSTOM_ORDER_FILENAME_MAX,
  CUSTOM_ORDER_FILE_TYPES,
  CUSTOM_ORDER_MAX_FILES,
  CUSTOM_ORDER_MAX_FILE_BYTES,
} from "@/lib/schemas/custom-order";
import { SITE_LEAD_FILES_TABLE, memoryCustomOrderFileStore, validFiles, validStoredFilename } from "./custom-order-files";
import { fromByteaHex, toByteaHex } from "./custom-order-files-postgres";
import { validSiteLead } from "./site-leads";

/**
 * Issue #178: the artwork store's rules, its in-memory reference, and
 * migration 0063 checked as a file. The database proof (RLS, the composite
 * key, the cascade, the DOWN block) is scripts/custom-order-scratch-proof.sh.
 */

const A = "tenant-a";
const B = "tenant-b";
const LEAD_A = "11111111-1111-4111-8111-111111111111";
const LEAD_B = "22222222-2222-4222-8222-222222222222";
const png = (n = 16) => {
  const b = new Uint8Array(n);
  b.set([0x89, 0x50, 0x4e, 0x47]);
  return b;
};

describe("the artwork store (in memory, the reference)", () => {
  const harness = () => {
    const leads = new Set([`${A}/${LEAD_A}`, `${B}/${LEAD_B}`]);
    const store = memoryCustomOrderFileStore((slug, id) => leads.has(`${slug}/${id}`));
    return { leads, store };
  };

  it("keeps each tenant's files to itself", async () => {
    const { store } = harness();
    await store.insertFiles(A, LEAD_A, [{ filename: "a.png", contentType: "image/png", bytes: png() }]);
    await store.insertFiles(B, LEAD_B, [{ filename: "b.png", contentType: "image/png", bytes: png(20) }]);
    const [a] = await store.listForTenant(A);
    const [b] = await store.listForTenant(B);
    expect(a?.filename).toBe("a.png");
    expect(b?.filename).toBe("b.png");
    expect(await store.readFile(B, a!.id)).toBeNull();
    expect(await store.readFile(A, b!.id)).toBeNull();
    expect((await store.readFile(A, a!.id))?.byteSize).toBe(16);
    expect((await store.readFile(A, a!.id))?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a request that is not this tenant's, and a second batch on one request", async () => {
    const { store } = harness();
    await expect(store.insertFiles(A, LEAD_B, [{ filename: "a.png", contentType: "image/png", bytes: png() }])).rejects.toThrow();
    await store.insertFiles(A, LEAD_A, [{ filename: "a.png", contentType: "image/png", bytes: png() }]);
    await expect(store.insertFiles(A, LEAD_A, [{ filename: "c.png", contentType: "image/png", bytes: png() }])).rejects.toThrow();
  });

  it("drops a request's files when the request is gone (0063's cascade)", async () => {
    const { leads, store } = harness();
    await store.insertFiles(A, LEAD_A, [{ filename: "a.png", contentType: "image/png", bytes: png() }]);
    const [a] = await store.listForTenant(A);
    leads.delete(`${A}/${LEAD_A}`);
    expect(await store.listForTenant(A)).toEqual([]);
    expect(await store.readFile(A, a!.id)).toBeNull();
    expect(store.count()).toBe(0);
  });

  it("validates count, type, size and name, never quoting a value", () => {
    const one = { filename: "a.png", contentType: "image/png" as const, bytes: png() };
    expect(() => validFiles("op", LEAD_A, [])).toThrow(/files/);
    expect(() => validFiles("op", LEAD_A, Array(CUSTOM_ORDER_MAX_FILES + 1).fill(one))).toThrow(/files/);
    expect(() => validFiles("op", "nope", [one])).toThrow(/leadId/);
    expect(() => validFiles("op", LEAD_A, [{ ...one, contentType: "image/svg+xml" }])).toThrow(/contentType/);
    expect(() => validFiles("op", LEAD_A, [{ ...one, bytes: new Uint8Array(CUSTOM_ORDER_MAX_FILE_BYTES + 1) }])).toThrow(/bytes/);
    expect(() => validFiles("op", LEAD_A, [{ ...one, bytes: new Uint8Array() }])).toThrow(/bytes/);
    expect(() => validFiles("op", LEAD_A, [{ ...one, filename: "../a.png" }])).toThrow(/filename/);
    expect(validStoredFilename("x".repeat(CUSTOM_ORDER_FILENAME_MAX))).toBe(true);
    expect(validStoredFilename("x".repeat(CUSTOM_ORDER_FILENAME_MAX + 1))).toBe(false);
    expect(validStoredFilename(" a.png")).toBe(false);
    expect(validStoredFilename("a\nb.png")).toBe(false);
  });

  it("round-trips bytes through PostgREST's bytea text form", () => {
    const bytes = new Uint8Array([0, 1, 254, 255, 0x89]);
    expect(toByteaHex(bytes)).toBe("\\x0001feff89");
    expect(fromByteaHex(toByteaHex(bytes))).toEqual(bytes);
  });
});

describe("site_leads accepts an apparel_print request with the order fields only", () => {
  const base = { formVersion: "a".repeat(64), name: "Dana", phone: "6165550177", email: null, message: null, receivedAt: new Date("2026-11-11T00:00:00Z") };
  it("order fields on apparel_print; never on another pack, and no quote extra on apparel_print", () => {
    expect(() => validSiteLead("op", { ...base, pack: "apparel_print", extra: { garment: "Hoodies", quantity: "24", artwork_files: "2" } })).not.toThrow();
    expect(() => validSiteLead("op", { ...base, pack: "trades_replacement", extra: { garment: "Hoodies" } })).toThrow(/extra/);
    expect(() => validSiteLead("op", { ...base, pack: "apparel_print", extra: { town_or_zip: "49503" } })).toThrow(/extra/);
    expect(() => validSiteLead("op", { ...base, pack: "apparel_print", extra: { garment: "x".repeat(81) } })).toThrow(/extra/);
    expect(() => validSiteLead("op", { ...base, pack: "apparel_print", extra: { artwork_files: "12" } })).toThrow(/extra/);
  });

  it("keeps extra under the byte budget even in four-byte characters", () => {
    const emoji = "\u{1F455}";
    const extra = { garment: emoji.repeat(80), sizes: emoji.repeat(120), colors: emoji.repeat(120) };
    expect(Buffer.byteLength(JSON.stringify(extra))).toBeGreaterThan(CUSTOM_ORDER_EXTRA_MAX_BYTES);
    expect(() => validSiteLead("op", { ...base, pack: "apparel_print", extra })).toThrow(/extra/);
  });
});

describe("0063_custom_order_files.sql", () => {
  const DIR = join(process.cwd(), "supabase/migrations");
  const SQL = readFileSync(join(DIR, "0063_custom_order_files.sql"), "utf8");
  const CODE = SQL.split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  it("is the only 0063, says it is not applied, names the issue, and takes none of the reserved numbers", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0063_"))).toEqual(["0063_custom_order_files.sql"]);
    expect(SQL).toMatch(/^-- 0063: .*issue #178/);
    expect(SQL).toContain("NOT APPLIED");
    for (const n of ["0057", "0059", "0060", "0061", "0062"]) expect(readdirSync(DIR).filter((f) => f.startsWith(`${n}_`) && f.includes("custom_order"))).toEqual([]);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("matches the app's limits and types", () => {
    expect(CODE).toContain(`create table ${SITE_LEAD_FILES_TABLE} (`);
    expect(CODE).toContain(`check (position between 0 and ${CUSTOM_ORDER_MAX_FILES - 1})`);
    expect(CODE).toContain(`check (byte_size between 1 and ${CUSTOM_ORDER_MAX_FILE_BYTES})`);
    expect(CODE).toContain(`length(filename) between 1 and ${CUSTOM_ORDER_FILENAME_MAX}`);
    const types = /content_type in \(([^)]*)\)/.exec(CODE);
    expect([...types![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(Object.keys(CUSTOM_ORDER_FILE_TYPES));
  });

  it("ties every file to its own tenant's request, deleted with it", () => {
    expect(CODE).toContain("alter table site_leads add constraint site_leads_tenant_id_key unique (tenant_id, id);");
    expect(CODE).toMatch(/foreign key \(tenant_id, lead_id\)\s+references site_leads \(tenant_id, id\) on delete cascade/);
  });

  it("is service role only, with no update for anyone", () => {
    expect(CODE).toContain("alter table site_lead_files enable row level security;");
    expect(CODE).toContain("revoke all on table site_lead_files from public, anon, authenticated, service_role;");
    expect(CODE).toContain("grant select, insert, delete on table site_lead_files to service_role;");
    expect(CODE).not.toMatch(/create policy/);
    expect(CODE).not.toMatch(/grant[^;]*update[^;]*site_lead_files/);
    expect(CODE).toContain("before update on site_lead_files");
  });

  it("carries a DOWN block that drops what it adds and restores 0025's CHECK", () => {
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)")).split("\n").filter((l) => l.startsWith("--   ")).map((l) => l.slice(5));
    expect(down[0]).toBe("drop table if exists public.site_lead_files;");
    expect(down.join("\n")).toContain("drop constraint if exists site_leads_tenant_id_key");
    expect(down.at(-1)).toContain("'professional_b2b'));");
    expect(down.at(-1)).not.toContain("apparel_print");
  });
});
