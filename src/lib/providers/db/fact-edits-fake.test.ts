import { describe, expect, it } from "vitest";
import { fakeDb } from "./fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import type { FactEditInsert } from "./types";
import { isDbError } from "./errors";

const A = "alpha-roofing";
const B = "bravo-roofing";
const AT = new Date("2026-10-28T15:00:00.000Z");

function edit(overrides: Partial<FactEditInsert> = {}): FactEditInsert {
  return {
    operatorId: "op_1",
    operatorName: "Dana Ops",
    stage: "post_claim",
    source: "owner_contact",
    fields: ["phone"],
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
    return isDbError(e) ? e.kind : "thrown";
  }
}

describe("fake factEdits (0040)", () => {
  it("records an edit per tenant and lists only that tenant's, newest first", async () => {
    const db = fakeDb();
    await ensureTenant(A, db);
    await ensureTenant(B, db);
    const first = await db.factEdits.insert(A, edit());
    const second = await db.factEdits.insert(A, edit({ createdAt: new Date(AT.getTime() + 1000), fields: ["hours", "services"] }));
    await db.factEdits.insert(B, edit());
    expect((await db.factEdits.listBySlug(A)).map((e) => e.id)).toEqual([second.id, first.id]);
    expect((await db.factEdits.listBySlug(B))).toHaveLength(1);
    expect(await db.factEdits.listBySlug("charlie-drains")).toEqual([]);
    expect(db.counts().factEdits).toBe(3);
  });

  it("holds 0040's row rules", async () => {
    const db = fakeDb();
    await ensureTenant(A, db);
    expect(await kind(db.factEdits.insert(A, edit({ stage: "pre_claim", source: "owner_contact" })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert(A, edit({ stage: "pre_claim", source: "business_website", changeRequestId: "00000000-0000-4000-8000-000000000001" })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert(A, edit({ fields: ["displayName"] })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert(A, edit({ fields: [] })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert(A, edit({ factsAfter: "a".repeat(64) })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert(A, edit({ source: "owner_correction" })))).toBe("invalid_request");
    expect(await kind(db.factEdits.insert("charlie-drains", edit()))).toBe("not_found");
    expect(await db.factEdits.listBySlug(A)).toEqual([]);
  });

  it("a change request of another tenant is refused, and Mark done takes only an edit naming the request", async () => {
    const db = fakeDb();
    await ensureTenant(A, db);
    await ensureTenant(B, db);
    const req = { requestedBy: "acct", summary: "New phone", pagePath: "/", detail: null, requestedAt: AT };
    const mine = await db.changeRequests.insert(A, req);
    const theirs = await db.changeRequests.insert(B, req);
    expect(await kind(db.factEdits.insert(A, edit({ source: "owner_change_request", changeRequestId: theirs.id })))).toBe("constraint");

    const linked = await db.factEdits.insert(A, edit({ source: "owner_change_request", changeRequestId: mine.id }));
    const unlinked = await db.factEdits.insert(A, edit());
    expect(await kind(db.changeRequests.updateStatus(A, mine.id, "done", AT, unlinked.id))).toBe("constraint");
    expect(await kind(db.changeRequests.updateStatus(A, mine.id, "in_progress", AT, linked.id))).toBe("constraint");
    expect(await db.changeRequests.updateStatus(A, mine.id, "done", AT, linked.id)).toBe(true);
    // Set once: another edit cannot replace it, and a plain status move keeps it.
    expect(await kind(db.changeRequests.updateStatus(A, mine.id, "done", AT, unlinked.id))).toBe("constraint");
    expect(await db.changeRequests.updateStatus(A, mine.id, "done", AT)).toBe(true);
    const [done] = await db.changeRequests.listForOpsRecentDone(10);
    expect(done).toMatchObject({ id: mine.id, closedByEditId: linked.id });
  });
});
