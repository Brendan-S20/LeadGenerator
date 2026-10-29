/**
 * 0040 on scratch Postgres (issue #99): `fact_edits` through the real adapter,
 * and the trigger and grants that hold the rules the fake mirrors. Skips,
 * loudly, without a scratch cluster (docs/11).
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { isDbError } from "./errors";
import type { Db, FactEditInsert } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/fact-edits.pg.test.ts");
const A = "alpha-roofing";
const B = "bravo-roofing";
const AT = new Date("2026-10-28T15:00:00.000Z");

async function seed(db: Db, slugs: readonly string[]): Promise<void> {
  const orgId = (await db.organizations.getIdByName("The North")) as string;
  for (const slug of slugs) await db.tenants.insert({ orgId, slug });
}

function edit(overrides: Partial<FactEditInsert> = {}): FactEditInsert {
  return {
    operatorId: "op_1",
    operatorName: "Dana Ops",
    stage: "post_claim",
    source: "owner_contact",
    fields: ["phone", "hours"],
    factsBefore: "a".repeat(64),
    factsAfter: "b".repeat(64),
    correctionId: null,
    changeRequestId: null,
    createdAt: AT,
    ...overrides,
  };
}

async function kind(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return isDbError(e) ? e.kind : `thrown: ${e instanceof Error ? e.message : String(e)}`;
  }
}

const request = { requestedBy: "acct", summary: "New phone", pagePath: "/", detail: null, requestedAt: AT };

describe.skipIf(!config)("fact edits on scratch Postgres with 0040", () => {
  const stack = useScratchStack(config);

  it("inserts and lists one tenant's edits, newest first, field names and digests only", async () => {
    const s = stack();
    await seed(s.db, [A, B]);
    const first = await s.db.factEdits.insert(A, edit());
    const second = await s.db.factEdits.insert(A, edit({ createdAt: new Date(AT.getTime() + 1000), fields: ["services"] }));
    await s.db.factEdits.insert(B, edit());
    const rows = await s.db.factEdits.listBySlug(A);
    expect(rows.map((r) => r.id)).toEqual([second.id, first.id]);
    expect(rows[1]).toMatchObject({ slug: A, stage: "post_claim", source: "owner_contact", fields: ["phone", "hours"], operatorName: "Dana Ops" });
    expect(await s.db.factEdits.listBySlug("charlie-drains")).toEqual([]);
  });

  it("the schema refuses another tenant's change request, and rows are never changed", async () => {
    const s = stack();
    await seed(s.db, [A, B]);
    const theirs = await s.db.changeRequests.insert(B, request);
    expect(await kind(s.db.factEdits.insert(A, edit({ source: "owner_change_request", changeRequestId: theirs.id })))).toBe("constraint");
    // No report with this id: the trigger refuses it, with no foreign key needed.
    expect(await kind(s.db.factEdits.insert(A, edit({ source: "owner_correction", correctionId: "00000000-0000-4000-8000-00000000abcd" })))).toBe("constraint");
    const row = await s.db.factEdits.insert(A, edit());
    await expect(s.sqlAs("service_role", `update fact_edits set fields = '{email}' where id = '${row.id}';`)).rejects.toThrow();
    await expect(s.sqlAs("service_role", `delete from fact_edits where id = '${row.id}';`)).rejects.toThrow();
    // A pre-claim row naming a request is refused by the stage check itself.
    const mine = await s.db.changeRequests.insert(A, request);
    await expect(
      s.sqlAs(
        "postgres",
        `insert into fact_edits (tenant_id, operator_id, operator_name, stage, source, fields, facts_before, facts_after, change_request_id)
         select tenant_id, 'op', 'Op', 'pre_claim', 'business_website', '{phone}', repeat('a',64), repeat('b',64), id from change_requests where id = '${mine.id}';`,
      ),
    ).rejects.toThrow();
  });

  it("an unclaimed prospect's delete takes its edits with it (the INV-10 purge path)", async () => {
    const s = stack();
    await seed(s.db, [A]);
    await s.db.factEdits.insert(A, edit({ stage: "pre_claim", source: "business_website" }));
    await s.sqlAs("postgres", `delete from tenants where slug = '${A}';`);
    const left = await s.sql<{ n: number }>("select count(*)::int as n from fact_edits;");
    expect(left[0]?.n).toBe(0);
  });

  it("Mark done records only an edit of this tenant naming this request, once", async () => {
    const s = stack();
    await seed(s.db, [A]);
    const mine = await s.db.changeRequests.insert(A, request);
    const linked = await s.db.factEdits.insert(A, edit({ source: "owner_change_request", changeRequestId: mine.id }));
    const unlinked = await s.db.factEdits.insert(A, edit());
    expect(await kind(s.db.changeRequests.updateStatus(A, mine.id, "done", AT, unlinked.id))).toBe("constraint");
    expect(await kind(s.db.changeRequests.updateStatus(A, mine.id, "in_progress", AT, linked.id))).toBe("constraint");
    expect(await s.db.changeRequests.updateStatus(A, mine.id, "done", AT, linked.id)).toBe(true);
    expect(await kind(s.db.changeRequests.updateStatus(A, mine.id, "done", AT, unlinked.id))).toBe("constraint");
    // A plain status move does not clear it.
    expect(await s.db.changeRequests.updateStatus(A, mine.id, "done", new Date(AT.getTime() + 5000))).toBe(true);
    const [done] = await s.db.changeRequests.listForOpsRecentDone(10);
    expect(done).toMatchObject({ id: mine.id, status: "done", closedByEditId: linked.id });
    expect(await s.db.changeRequests.listForOpsOpen()).toEqual([]);
  });
});
