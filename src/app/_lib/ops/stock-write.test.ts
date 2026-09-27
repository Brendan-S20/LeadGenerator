import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { applyStockWrite } from "./stock-write";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { fakeDb, type Db } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { approvedLibraryPhoto } from "@/app/_lib/media/testing";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";

/**
 * `applyStockWrite` and INV-28 clause 5 condition 2 (every console write records
 * one ops_audit row naming the operator), for the one stock verb with more than
 * one write: withdraw marks the library row, then every tenant copy, then reads
 * the tenants using it. Once the library row has moved the photo has stopped
 * serving everywhere, so a later step that throws must not skip the audit row.
 * The gate and mutation proofs for this route are in
 * `src/app/control/ops/stock/act/route.test.ts`, unchanged.
 */

const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;
const PHOTO = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-09-26T00:00:00.000Z", expiresAt: "2026-09-27T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-09-26T00:00:00.000Z", disabledAt: null },
};

let base: Db;
let audit: OpsAuditEntry[];

function withdrawReq(): NextRequest {
  const csrf = opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string;
  return new NextRequest("http://localhost/control/ops/stock/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ action: "withdraw", id: PHOTO, confirm: "1", csrf }).toString(),
  });
}

function installAudit(append: (e: OpsAuditEntry) => Promise<void>): void {
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: append });
}

/** The fake db with one stock media method replaced. */
function dbWith(over: Partial<Db["stockMedia"]>): Db {
  return { ...base, stockMedia: { ...base.stockMedia, ...over } };
}

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  base = fakeDb();
  await approvedLibraryPhoto(stockTablesFrom(base), PHOTO);
  audit = [];
  installAudit(async (e) => {
    audit.push(e);
  });
});

afterEach(() => {
  installOpsAccounts(null);
  setStoreDbForTests(null);
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("condition 2: a withdraw whose library row moved is audited even when a later step throws", () => {
  it("the tenant-copy update throws: exactly one stock.withdraw row, naming the step and the error class", async () => {
    setStoreDbForTests(
      dbWith({
        markWithdrawn: async () => {
          throw new Error("update refused for owner@example.test");
        },
      }),
    );
    const res = await applyStockWrite(withdrawReq(), GATE);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock");
    expect((await base.stockPhotos.getById(PHOTO))?.status).toBe("withdrawn");
    expect(audit).toEqual([
      { operatorId: "op-1", action: "stock.withdraw", target: PHOTO, detail: { pack: "trades_replacement", markTenantCopies: "threw", error: "Error" } },
    ]);
    expect(JSON.stringify(audit)).not.toContain("owner@example.test");
  });

  it("the tenants-using read throws after both writes: exactly one row, naming that step", async () => {
    setStoreDbForTests(
      dbWith({
        listForOps: async () => {
          throw new Error("read refused");
        },
      }),
    );
    const res = await applyStockWrite(withdrawReq(), GATE);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock");
    expect(audit).toEqual([
      { operatorId: "op-1", action: "stock.withdraw", target: PHOTO, detail: { pack: "trades_replacement", tenantsUsing: "threw", error: "Error" } },
    ]);
  });

  it("a throw before the library row moves writes no row, as before", async () => {
    setStoreDbForTests({
      ...base,
      stockPhotos: {
        ...base.stockPhotos,
        withdraw: async () => {
          throw new Error("update refused");
        },
      },
    });
    const res = await applyStockWrite(withdrawReq(), GATE);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock");
    expect((await base.stockPhotos.getById(PHOTO))?.status).toBe("approved");
    expect(audit).toEqual([]);
  });

  it("a completed withdraw keeps its one row with the unchanged detail", async () => {
    setStoreDbForTests(base);
    await applyStockWrite(withdrawReq(), GATE);
    expect(audit).toEqual([{ operatorId: "op-1", action: "stock.withdraw", target: PHOTO, detail: { pack: "trades_replacement" } }]);
  });
});

describe("an audit-write failure never hides what the write did", () => {
  it("adds audit=failed to the redirect instead of throwing, after a thrown later step", async () => {
    installAudit(async () => {
      throw new Error("ops_audit insert refused");
    });
    setStoreDbForTests(
      dbWith({
        markWithdrawn: async () => {
          throw new Error("update refused");
        },
      }),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyStockWrite(withdrawReq(), GATE);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock?audit=failed");
      expect(logged.mock.calls).toEqual([["[ops] ops_audit row not written for stock.withdraw: Error"]]);
    } finally {
      logged.mockRestore();
    }
  });
});
