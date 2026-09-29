/**
 * The real `postgresDb().factAttestations` and `.factCorrections` against
 * migration 0021 on scratch Postgres, through PostgREST 12, the way the live
 * project serves it (L10-kk2). The shared contract runs here and over the
 * fake in `fact-confirm-fake.test.ts`; the cases below are the ones only a
 * database can prove: that a confirmation is one statement and lands all or
 * none, that every row carries the caller's tenant and no value, that the
 * CONFIRM wizard's unversioned rows stay out of the list, that 0021's grants
 * are enough for every method, and that the app's own store picks both
 * tables up off `Db` by name. Skips loudly without a cluster.
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { attestationStoreFor, currentConfirmation, openCorrections, recordConfirmation } from "@/app/_lib/sites/attestations";
import { A, B, confirmation, factConfirmContract, report, V1 } from "./fact-confirm-contract";
import { DbError } from "./errors";
import { silentDbLogger } from "./log";
import { postgresDb } from "./postgres";
import type { Db } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/fact-confirm.pg.test.ts");

async function seed(db: Db, slugs: readonly string[]): Promise<void> {
  const orgId = (await db.organizations.getIdByName("The North")) as string;
  for (const slug of slugs) await db.tenants.insert({ orgId, slug });
}

interface Sent {
  method: string;
  path: string;
  prefer: string;
  body: unknown;
}

/**
 * The real adapter over the same PostgREST, with every request recorded. With
 * `loseFirstAnswer`, the first request matching it is forwarded (so it lands)
 * and its answer replaced by a 503, the way a gateway loses one; the client's
 * own retry then replays the identical request.
 */
function watchedDb(s: ScratchStack, loseFirstAnswer?: (req: Sent) => boolean): { db: Db; sent: Sent[] } {
  const sent: Sent[] = [];
  let lost = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const req: Sent = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname.replace(/^\/rest\/v1/, ""),
      prefer: headers.get("prefer") ?? "",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
    sent.push(req);
    const response = await fetch(input, init);
    if (!lost && loseFirstAnswer?.(req)) {
      lost = true;
      return new Response(JSON.stringify({ message: "upstream" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    return response;
  }) as typeof fetch;
  const db = postgresDb({ env: s.restEnv, logger: silentDbLogger, fetchImpl, maxAttempts: 2, sleep: async () => {} });
  return { db, sent };
}

async function tenantId(s: ScratchStack, slug: string): Promise<string> {
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

describe.skipIf(!config)("fact confirmation on scratch Postgres with 0021", () => {
  const stack = useScratchStack(config);

  factConfirmContract({ db: () => stack().db, seed });

  it("all or none: one row the schema refuses aborts the whole confirmation, because it is one INSERT statement", async () => {
    const s = stack();
    await seed(s.db, [A]);
    // A scratch-only CHECK that passes the adapter's own validation and
    // refuses exactly one row: the LAST of the confirmation, so a row-by-row
    // writer would already have landed every row before it.
    const poisoned = "f".repeat(64);
    await s.sqlAs("postgres", `alter table fact_attestations add constraint scratch_refuse_one check (confirmed_value_sha256 <> '${poisoned}');`);
    try {
      const rows = confirmation(["displayName", "phone", "email", "hours", "services", "gallery"]);
      rows[rows.length - 1] = { ...rows[rows.length - 1]!, confirmedValueSha256: poisoned };
      const error = await s.db.factAttestations.insertConfirmation(A, rows).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(DbError);
      expect(error).toMatchObject({ kind: "constraint", code: "23514", constraint: "scratch_refuse_one" });
      expect(await s.sql("select count(*)::int as n from fact_attestations")).toEqual([{ n: 0 }]);
      expect(await s.db.factAttestations.listBySlug(A)).toEqual([]);

      // The same confirmation without the poisoned row lands whole.
      await s.db.factAttestations.insertConfirmation(A, rows.slice(0, -1));
      expect(await s.sql("select count(*)::int as n from fact_attestations")).toEqual([{ n: 5 }]);
    } finally {
      await s.sqlAs("postgres", "alter table fact_attestations drop constraint scratch_refuse_one;");
    }
  });

  it("a confirmation is exactly one POST of every row, repeat safe on the primary key", async () => {
    const s = stack();
    await seed(s.db, [A]);
    const { db, sent } = watchedDb(s);
    await db.factAttestations.insertConfirmation(A, confirmation(["phone", "email", "hours"]));
    const writes = sent.filter((r) => r.method !== "GET");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: "POST", path: "/fact_attestations" });
    expect(writes[0]!.prefer).toMatch(/resolution=ignore-duplicates/);
    expect(writes[0]!.body).toHaveLength(3);
  });

  it("a confirmation whose answer is lost is replayed by the client and lands once, whole", async () => {
    const s = stack();
    await seed(s.db, [A]);
    const { db, sent } = watchedDb(s, (r) => r.method === "POST" && r.path === "/fact_attestations");
    await db.factAttestations.insertConfirmation(A, confirmation(["phone", "email", "hours"]));
    const posts = sent.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toEqual(posts[0]!.body);
    expect(await s.sql("select count(*)::int as n from fact_attestations")).toEqual([{ n: 3 }]);
  });

  it("a report and a resolution whose answers are lost are replayed and each land once", async () => {
    const s = stack();
    await seed(s.db, [A]);
    const insert = watchedDb(s, (r) => r.method === "POST" && r.path === "/fact_corrections");
    const row = await insert.db.factCorrections.insert(A, report());
    expect(insert.sent.filter((r) => r.method === "POST")).toHaveLength(2);
    expect(await s.sql("select count(*)::int as n from fact_corrections")).toEqual([{ n: 1 }]);
    const act = { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" as const };
    const resolve = watchedDb(s, (r) => r.method === "PATCH");
    expect(await resolve.db.factCorrections.resolve(A, row.id, act)).toEqual({ ...row, ...act });
    expect(resolve.sent.filter((r) => r.method === "PATCH")).toHaveLength(2);
  });

  it("every row carries the caller's tenant, the version and the group, and a digest, never the value", async () => {
    const s = stack();
    await seed(s.db, [A, B]);
    const rows = confirmation(["phone", "hours"]);
    await s.db.factAttestations.insertConfirmation(A, rows);
    const a = await tenantId(s, A);
    const stored = await s.sql<{ tenant_id: string; facts_version: string; confirmation_id: string; provenance: string; suggestion_shown: boolean }>(
      "select tenant_id, facts_version, confirmation_id, provenance, suggestion_shown from fact_attestations",
    );
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row).toEqual({ tenant_id: a, facts_version: V1, confirmation_id: rows[0]!.confirmationId, provenance: "operator", suggestion_shown: false });
    }
    const columns = await s.sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name = 'fact_attestations' order by column_name",
    );
    // No column could hold a value: the ledger is digests, wording and who and when.
    expect(columns.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(["value"]));
  });

  it("a report is stored on the caller's tenant, and resolve sets exactly the three resolution columns", async () => {
    const s = stack();
    await seed(s.db, [A, B]);
    const onB = await s.db.factCorrections.insert(B, report({ fields: ["hours"], note: "We close at 5 now." }));
    const [row] = await s.sql<{ tenant_id: string; resolved_at: string | null }>(`select tenant_id, resolved_at from fact_corrections where id = '${onB.id}'`);
    expect(row).toEqual({ tenant_id: await tenantId(s, B), resolved_at: null });
    await s.db.factCorrections.resolve(B, onB.id, { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "no_change_needed" });
    expect(
      await s.sql(`select note, fields, reported_by, resolved_by, resolution, resolved_at = '2026-09-29T16:00:00Z'::timestamptz as at from fact_corrections`),
    ).toEqual([{ note: "We close at 5 now.", fields: ["hours"], reported_by: "acct_owner_a", resolved_by: "Brendan North", resolution: "no_change_needed", at: true }]);
  });

  it("the CONFIRM wizard's unversioned rows never appear in the list", async () => {
    const s = stack();
    await seed(s.db, [A]);
    await s.sqlAs(
      "service_role",
      `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording)
       values ('${await tenantId(s, A)}', 'phone', 'typed', false, 'no_suggestion_shown', '${"c".repeat(64)}', 'wizard');`,
    );
    expect(await s.db.factAttestations.listBySlug(A)).toEqual([]);
    await s.db.factAttestations.insertConfirmation(A, confirmation(["phone"]));
    expect((await s.db.factAttestations.listBySlug(A)).map((r) => r.field)).toEqual(["phone"]);
  });

  it("a row with a version but another provenance fails the read loudly rather than being skipped", async () => {
    const s = stack();
    await seed(s.db, [A]);
    await s.sqlAs(
      "service_role",
      `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor, facts_version, confirmation_id)
       values ('${await tenantId(s, A)}', 'phone', 'typed', false, 'no_suggestion_shown', '${"c".repeat(64)}', 'x', 'acct', '${V1}', gen_random_uuid());`,
    );
    await expect(s.db.factAttestations.listBySlug(A)).rejects.toMatchObject({ kind: "malformed_response" });
  });

  it("the app's store picks both tables up off Db by name: confirm, report, hold, resolve, all through PostgREST", async () => {
    const s = stack();
    await seed(s.db, [A]);
    const store = attestationStoreFor("postgres");
    expect(store).not.toBeNull();
    const facts = { displayName: "Alpha Roofing", phone: "(555) 010-0100", services: [{ name: "Roof repair" }] };
    const { confirmationId } = await recordConfirmation(A, { facts, factsVersion: V1, actor: "acct_owner_a", wording: "I checked every fact above." }, store!);
    expect(currentConfirmation(await store!.attestations.listBySlug(A), facts, V1)).toMatchObject({ confirmationId, actor: "acct_owner_a" });
    const reported = await store!.corrections.insert(A, report());
    expect(openCorrections(await store!.corrections.listBySlug(A)).map((c) => c.id)).toEqual([reported.id]);
    await store!.corrections.resolve(A, reported.id, { resolvedBy: "Brendan North", resolvedAt: "2026-09-29T16:00:00.000Z", resolution: "facts_updated" });
    expect(openCorrections(await store!.corrections.listBySlug(A))).toEqual([]);
    expect(JSON.stringify(await s.sql("select * from fact_attestations"))).not.toContain("555");
  });
});
