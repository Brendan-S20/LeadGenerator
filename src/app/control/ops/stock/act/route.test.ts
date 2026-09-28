import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The stock write handler at its enforcement point (ADR-0022 decision 6a, INV-28
 * clause 5 amendment). These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF (amendment condition 1, the load-bearing gate). The first
 * `describe` proves a read-only OPS_TOKEN session reaching each write verb is
 * refused and mutates nothing: the seeded photo keeps its status and no ops_audit
 * row is written. To prove the test bites, drop the capability check in
 * `route.ts` (change `requireWriteOperator` to `requireOperator` and feed the
 * write path a forged session) and this test goes red: the read-only session
 * then reaches the store and approves the photo. It is reverted; the guarantee is
 * that `requireWriteOperator` is the first and only thing standing between a
 * read-only session and a write.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { POST } from "./route";
import {
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
} from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { fakeDb, type Db } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { approvedLibraryPhoto, libraryRowFor, memoryBytesStore, type MemoryBytesStore } from "@/app/_lib/media/testing";
import { setStockRejectBytesForTests } from "@/app/_lib/ops/stock-write";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

const PENDING_APPROVE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PENDING_REJECT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const APPROVED_WITHDRAW = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let db: Db;
let accounts: OpsAccounts;
let auditRows: OpsAuditEntry[];
let writeCookie: string;
let operatorId: string;
let rejectBytes: MemoryBytesStore;

async function seed(): Promise<void> {
  const tables = stockTablesFrom(db);
  await db.stockPhotos.insertPending(libraryRowFor(PENDING_APPROVE, { providerPhotoId: "5000001" }));
  await db.stockPhotos.insertPending(libraryRowFor(PENDING_REJECT, { providerPhotoId: "5000002" }));
  await approvedLibraryPhoto(tables, APPROVED_WITHDRAW, { providerPhotoId: "5000003" });
}

function status(id: string): Promise<string | undefined> {
  return db.stockPhotos.getById(id).then((r) => r?.status);
}

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3000",
    "content-type": "application/x-www-form-urlencoded",
    origin,
  };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/stock/act", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  db = fakeDb();
  setStoreDbForTests(db);
  // The reject's byte delete goes to a double, never the live bucket.
  rejectBytes = memoryBytesStore();
  setStockRejectBytesForTests(rejectBytes);
  await seed();

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  const session = await base.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  accounts = { ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } };
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  setStoreDbForTests(null);
  setStockRejectBytesForTests(null);
  shared.cookie = undefined;
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("MUTATION PROOF: a read-only session cannot reach any stock write", () => {
  const cases: Array<{ verb: string; fields: Record<string, string>; target: string }> = [
    { verb: "approve", fields: { action: "approve", id: PENDING_APPROVE, attest: "1" }, target: PENDING_APPROVE },
    { verb: "reject", fields: { action: "reject", id: PENDING_REJECT, confirm: "1" }, target: PENDING_REJECT },
    { verb: "withdraw", fields: { action: "withdraw", id: APPROVED_WITHDRAW, confirm: "1", reason: "rights_request" }, target: APPROVED_WITHDRAW },
  ];

  for (const { verb, fields, target } of cases) {
    it(`refuses ${verb} from an OPS_TOKEN read-only session and mutates nothing`, async () => {
      const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
      shared.cookie = readCookie;
      const before = await status(target);
      // The read session even carries a CSRF token valid for its own cookie, so the
      // ONLY thing refusing it is the write-capability gate, not CSRF.
      const csrf = opsCsrfToken(readCookie) as string;
      await expect(POST(actReq(readCookie, { ...fields, csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
      expect(await status(target)).toBe(before);
      expect(auditRows).toEqual([]);
      expect(rejectBytes.removals).toEqual([]);
    });
  }

  it("refuses a revoked write session and mutates nothing", async () => {
    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Gone Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    await base.revokeSession(session.id);
    auditRows = [];
    installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } });
    shared.cookie = cookie;
    const csrf = opsCsrfToken(cookie) as string;
    await expect(POST(actReq(cookie, { action: "approve", id: PENDING_APPROVE, attest: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await status(PENDING_APPROVE)).toBe("pending");
    expect(auditRows).toEqual([]);
  });
});

describe("a write-capable operator, with CSRF and same-origin, can act", () => {
  it("approves a pending photo and records one ops_audit row", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", id: PENDING_APPROVE, attest: "1", csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock");
    expect(await status(PENDING_APPROVE)).toBe("approved");
    expect(auditRows).toEqual([{ operatorId, action: "stock.approve", target: PENDING_APPROVE, detail: { pack: "trades_replacement" } }]);
  });

  it("rejects a pending photo with confirm, recording stock.reject", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "reject", id: PENDING_REJECT, confirm: "1", csrf }));
    expect(res.status).toBe(303);
    expect(await status(PENDING_REJECT)).toBe("rejected");
    expect(auditRows.map((r) => r.action)).toEqual(["stock.reject"]);
    expect(rejectBytes.removals).toEqual([PENDING_REJECT]);
  });

  it("withdraws an approved photo with confirm and a reason code, recording one stock.withdraw row with the reason (INV-29 P3 SR1)", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "withdraw", id: APPROVED_WITHDRAW, confirm: "1", reason: "rights_request", csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock?takedown=done&sites=0&open=0");
    expect(await status(APPROVED_WITHDRAW)).toBe("withdrawn");
    expect(auditRows.map((r) => r.action)).toEqual(["stock.withdraw"]);
    expect(auditRows[0]).toMatchObject({ operatorId, target: APPROVED_WITHDRAW, detail: { reason: "rights_request", tenants: 0 } });
  });

  it("a confirmed withdraw with no reason code bounces to its confirm page and mutates nothing", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "withdraw", id: APPROVED_WITHDRAW, confirm: "1", csrf }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/stock/confirm?action=withdraw&id=${APPROVED_WITHDRAW}&need=reason`);
    expect(await status(APPROVED_WITHDRAW)).toBe("approved");
    expect(auditRows).toEqual([]);
  });
});

describe("the write is refused unless every control passes, and mutates nothing when refused", () => {
  it("refuses a bad CSRF token", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "approve", id: PENDING_APPROVE, attest: "1", csrf: "wrong" }));
    expect(res.status).toBe(404);
    expect(await status(PENDING_APPROVE)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("refuses a cross-origin request", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", id: PENDING_APPROVE, attest: "1", csrf }, "http://evil.example"));
    expect(res.status).toBe(404);
    expect(await status(PENDING_APPROVE)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("bounces a destructive verb without confirm to the confirm page and mutates nothing", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "reject", id: PENDING_REJECT, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/stock/confirm?action=reject&id=${PENDING_REJECT}`);
    expect(await status(PENDING_REJECT)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("does not approve without the affirmed attestation", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", id: PENDING_APPROVE, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/stock");
    expect(await status(PENDING_APPROVE)).toBe("pending");
    expect(auditRows).toEqual([]);
  });
});
