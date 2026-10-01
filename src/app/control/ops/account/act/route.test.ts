import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * `POST /ops/account/act`, the operator's own password change (ADR-0029
 * decision 8, Deploy A). Gate tests, not skippable.
 *
 * THE MUTATION PROOF. A read-only OPS_TOKEN session, a revoked write session
 * and no session are each refused with the 404 and change nothing: the stored
 * hash is the same, no session is revoked, no audit row, no gate-state row.
 * To prove the test bites, change `requireWriteOperator` to `requireOperator`
 * in `route.ts` and feed the writer a forged session: the read-only cases go
 * red. Then the writer's own rules: the origin and the session-bound token;
 * the current password verified against the operator's row, after a
 * reservation in the shared 100-in-24-hours gate state; the new password
 * twice, under the NIST rules; and on success one `operator.password_changed`
 * row that records no value, the other sessions revoked, this one kept.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET, POST } from "./route";
import {
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
  verifyOperatorSecret,
} from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import {
  inMemoryOpsAccounts,
  installOpsAccounts,
  type OpsAccounts,
  type OpsAuditEntry,
  type OpsEmailAccounts,
} from "@/app/_lib/ops/accounts-db";
import { PASSWORD_CHANGE_AUDIT_ACTION } from "@/app/_lib/ops/password-change";
import { fakeDb, type OpsSigninFailuresTable } from "@/lib/providers/db";
import { setGateStateForTests, OPS_SIGNIN_FAILURE_CAP } from "@/app/control/ops/enter/gate-state";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const CURRENT = "heron at the cold lake 41";
const NEW = "seven cedar boats at anchor";
const EMAIL = "dana@example.com";
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let accounts: OpsAccounts & OpsEmailAccounts;
let auditRows: OpsAuditEntry[];
let operatorId: string;
let writeCookie: string;
let thisSession: string;
let otherSession: string;
let gate: OpsSigninFailuresTable;

const expiresAt = () => new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000);

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  const base = inMemoryOpsAccounts();
  const op = await base.createEmailOperator({ displayName: "Dana Ops", email: EMAIL, secretScrypt: hashOperatorSecret(CURRENT), passwordChangedAt: new Date("2026-09-30T00:00:00Z") });
  operatorId = op.id;
  const mine = await base.insertWriteSession({ operatorId, expiresAt: expiresAt() });
  const other = await base.insertWriteSession({ operatorId, expiresAt: expiresAt() });
  thisSession = mine.id;
  otherSession = other.id;
  writeCookie = (mintWriteSession({ sessionId: mine.id, expiresAt: new Date(mine.expiresAt) }) as { value: string }).value;
  auditRows = [];
  accounts = {
    ...base,
    appendAudit: async (e) => {
      auditRows.push(e);
      await base.appendAudit(e);
    },
  };
  installOpsAccounts(accounts);
  gate = fakeDb().opsSigninFailures;
  setGateStateForTests(gate);
});

afterEach(() => {
  installOpsAccounts(null);
  setGateStateForTests(null);
  shared.cookie = undefined;
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
  process.env.DATA_BACKEND = "files";
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

function actReq(cookie: string | undefined, fields: Record<string, string>, origin: string | null = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded" };
  if (origin !== null) headers.origin = origin;
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/account/act", { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

function change(cookie: string, overrides: Record<string, string> = {}): NextRequest {
  shared.cookie = cookie;
  return actReq(cookie, { current: CURRENT, password: NEW, confirm: NEW, csrf: opsCsrfToken(cookie) as string, ...overrides });
}

const storedHash = async () => ((await accounts.getOperator(operatorId)) as { secretScrypt: string }).secretScrypt;
const gateRows = () => gate.countSince(new Date(Date.now() - 3_600_000));
const location = (res: Response) => res.headers.get("location");

async function expectUnchanged(): Promise<void> {
  expect(verifyOperatorSecret(CURRENT, await storedHash())).toBe(true);
  expect(await accounts.getLiveSession(otherSession)).not.toBeNull();
  expect(auditRows).toEqual([]);
}

describe("MUTATION PROOF: only a live write session reaches the password change", () => {
  it("refuses an OPS_TOKEN read-only session with the 404 and changes nothing", async () => {
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    await expect(POST(change(readCookie))).rejects.toThrow("NEXT_NOT_FOUND");
    await expectUnchanged();
    expect(await gateRows()).toBe(0);
  });

  it("refuses a revoked write session and no session at all", async () => {
    await accounts.revokeSession(thisSession);
    await expect(POST(change(writeCookie))).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = undefined;
    await expect(POST(actReq(undefined, { current: CURRENT, password: NEW, confirm: NEW }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(verifyOperatorSecret(CURRENT, await storedHash())).toBe(true);
    expect(auditRows).toEqual([]);
  });

  it("GET is the same 404 for a write session, never a 405", async () => {
    shared.cookie = writeCookie;
    const res = await GET();
    expect(res.status).toBe(404);
  });
});

describe("the password change (ADR-0029 decision 8)", () => {
  it("changes the password, keeps this session, revokes the others, and audits with no value", async () => {
    const res = await POST(change(writeCookie));
    expect(res.status).toBe(303);
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=changed");

    const hash = await storedHash();
    expect(verifyOperatorSecret(NEW, hash)).toBe(true);
    expect(verifyOperatorSecret(CURRENT, hash)).toBe(false);
    expect(await accounts.getLiveSession(thisSession)).not.toBeNull();
    expect(await accounts.getLiveSession(otherSession)).toBeNull();
    expect((await accounts.getOperatorCredential(operatorId))?.passwordChangedAt).not.toBe("2026-09-30T00:00:00.000Z");

    expect(auditRows).toHaveLength(1);
    const row = auditRows[0] as OpsAuditEntry;
    expect(row.action).toBe(PASSWORD_CHANGE_AUDIT_ACTION);
    expect(row.action).toBe("operator.password_changed");
    expect(row.operatorId).toBe(operatorId);
    expect(row.detail).toEqual({ otherSessionsRevoked: 1 });
    const recorded = JSON.stringify(row);
    for (const secret of [CURRENT, NEW, hash]) expect(recorded).not.toContain(secret);
    // The comparison reserved one gate-state row first.
    expect(await gateRows()).toBe(1);
  });

  it("a wrong current password changes nothing, keeps its reservation row, and waits the fixed delay", async () => {
    const start = performance.now();
    const res = await POST(change(writeCookie, { current: "not my password, not at all" }));
    expect(performance.now() - start).toBeGreaterThanOrEqual(395);
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=refused");
    await expectUnchanged();
    expect(await gateRows()).toBe(1);
  });

  it("at the cap the current password is never compared, even a correct one", async () => {
    for (let i = 0; i < OPS_SIGNIN_FAILURE_CAP; i += 1) await gate.insert();
    const res = await POST(change(writeCookie));
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=refused");
    await expectUnchanged();
  });

  it("a gate-state fault refuses with no comparison", async () => {
    setGateStateForTests({
      countSince: async () => {
        throw new Error("down");
      },
      insert: async () => undefined,
      deleteExpired: async () => undefined,
    });
    const res = await POST(change(writeCookie));
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=refused");
    await expectUnchanged();
  });

  it("refuses a new password that breaks a rule, or does not match its confirm, before any reservation", async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ password: "short one", confirm: "short one" }, "too_short"],
      [{ password: "1qaz2wsx3edc4rfv", confirm: "1qaz2wsx3edc4rfv" }, "common"],
      [{ password: "dana likes the lake a lot", confirm: "dana likes the lake a lot" }, "contains_email"],
      [{ password: "customerready is my job", confirm: "customerready is my job" }, "contains_product"],
      [{ password: NEW, confirm: `${NEW}!` }, "mismatch"],
    ];
    for (const [fields, result] of cases) {
      const res = await POST(change(writeCookie, fields));
      expect(location(res), result).toBe(`http://localhost:3000/ops/account?result=${result}`);
    }
    await expectUnchanged();
    expect(await gateRows()).toBe(0);
  });

  it("refuses a cross-origin request, a missing origin, and a token from another session, with the 404", async () => {
    shared.cookie = writeCookie;
    const fields = { current: CURRENT, password: NEW, confirm: NEW, csrf: opsCsrfToken(writeCookie) as string };
    expect((await POST(actReq(writeCookie, fields, "https://evil.example"))).status).toBe(404);
    expect((await POST(actReq(writeCookie, fields, null))).status).toBe(404);
    const otherCookie = (mintWriteSession({ sessionId: otherSession, expiresAt: expiresAt() }) as { value: string }).value;
    expect((await POST(actReq(writeCookie, { ...fields, csrf: opsCsrfToken(otherCookie) as string }))).status).toBe(404);
    await expectUnchanged();
    expect(await gateRows()).toBe(0);
  });

  it("a failed audit write is flagged on the redirect, and the change stands", async () => {
    installOpsAccounts({
      ...accounts,
      appendAudit: async () => {
        throw new Error("ledger down");
      },
    });
    const res = await POST(change(writeCookie));
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=changed&audit=failed");
    expect(verifyOperatorSecret(NEW, await storedHash())).toBe(true);
  });

  it("is unavailable, and changes nothing, on a backing without the email methods", async () => {
    const { findOperatorByEmail: _f, getOperatorCredential: _g, createEmailOperator: _c, setOperatorEmail: _s, setOperatorPassword: _p, revokeOperatorSessions: _r, ...plain } = accounts;
    installOpsAccounts(plain);
    const res = await POST(change(writeCookie));
    expect(location(res)).toBe("http://localhost:3000/ops/account?result=unavailable");
    await expectUnchanged();
    expect(await gateRows()).toBe(0);
  });
});
