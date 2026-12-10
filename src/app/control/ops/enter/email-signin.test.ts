import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { inMemoryOpsAccounts, installOpsAccounts, type OpsAccounts, type OpsEmailAccounts } from "@/app/_lib/ops/accounts-db";
import { checkOperatorSession, hashOperatorSecret, OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import { fakeDb } from "@/lib/providers/db";
import { setGateStateForTests } from "./gate-state";
import { emailSignIn } from "./named-signin";
import { POST } from "./route";
import { EMAIL_FIELD, PASSPHRASE_FIELD, SIGN_IN_FAILED_LINE, SIGN_IN_FAILURE_DELAY_MS } from "./sign-in-form";

/**
 * ADR-0029 Deploy A: email plus password at /ops/enter mints a write session.
 * An unknown, disabled or password-less email is indistinguishable from a
 * wrong password, in the response and in the work done: each burns exactly one
 * scrypt comparison and gets the one fixed failure after the same delay.
 * Gate tests, not skippable.
 */

const PASSWORD = "heron at the cold lake 41";
// Every test here does real scrypt (about 0.3s each idle); the 5s default fails on a loaded machine (#559).
vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

const EMAIL = "bren@example.com";
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;
const savedToken = process.env.OPS_TOKEN;

let accounts: OpsAccounts & OpsEmailAccounts;
let operatorId: string;

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = "s".repeat(40);
  process.env.OPS_TOKEN = "maple ladder, quiet river at 42";
  setGateStateForTests(fakeDb().opsSigninFailures);
  accounts = inMemoryOpsAccounts();
  const op = await accounts.createEmailOperator({
    displayName: "Brendan",
    email: EMAIL,
    secretScrypt: hashOperatorSecret(PASSWORD),
    passwordChangedAt: new Date(),
  });
  operatorId = op.id;
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  setGateStateForTests(null);
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
});

/** Counts the scrypt comparisons a sign-in makes, and against which stored hashes. */
function countingVerify() {
  const seen: string[] = [];
  return {
    seen,
    verify: (presented: unknown, stored: string) => {
      seen.push(stored);
      return typeof presented === "string" && presented === PASSWORD && stored !== "absent";
    },
  };
}

describe("emailSignIn", () => {
  it("mints a write-capable session for a correct email and password, folding case and spaces", async () => {
    for (const typed of [EMAIL, "  Bren@Example.COM "]) {
      const result = await emailSignIn(typed, PASSWORD);
      expect(result).not.toBeNull();
      const verdict = checkOperatorSession((result as { value: string }).value);
      expect(verdict.ok && verdict.capability).toBe("write");
    }
  });

  it("returns null for a wrong password, an unknown email, a disabled operator, or a malformed address", async () => {
    expect(await emailSignIn(EMAIL, "not the password, not at all")).toBeNull();
    expect(await emailSignIn("ghost@example.com", PASSWORD)).toBeNull();
    expect(await emailSignIn("not an address", PASSWORD)).toBeNull();
    await accounts.disableOperator(operatorId);
    expect(await emailSignIn(EMAIL, PASSWORD)).toBeNull();
  });

  it("refuses an email account with no password set under the new rules (no password_changed_at)", async () => {
    const legacy = inMemoryOpsAccounts({
      operators: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          displayName: "Legacy",
          secretScrypt: hashOperatorSecret(PASSWORD),
          createdAt: new Date().toISOString(),
          disabledAt: null,
          email: "legacy@example.com",
          passwordChangedAt: null,
        },
      ],
    });
    installOpsAccounts(legacy);
    expect(await emailSignIn("legacy@example.com", PASSWORD)).toBeNull();
  });

  it("every refusal burns exactly one scrypt comparison, so an unknown email costs what a wrong password costs", async () => {
    const cases: Array<[string, string]> = [
      [EMAIL, "not the password, not at all"],
      ["ghost@example.com", PASSWORD],
      ["not an address", PASSWORD],
    ];
    for (const [email, password] of cases) {
      const c = countingVerify();
      expect(await emailSignIn(email, password, { verify: c.verify })).toBeNull();
      expect(c.seen, email).toHaveLength(1);
    }
    // Disabled: still one comparison, against the absent hash, never the operator's own.
    await accounts.disableOperator(operatorId);
    const c = countingVerify();
    expect(await emailSignIn(EMAIL, PASSWORD, { verify: c.verify })).toBeNull();
    expect(c.seen).toHaveLength(1);
    const own = (await accounts.getOperator(operatorId))?.secretScrypt;
    expect(c.seen[0]).not.toBe(own);
  });

  it("with no email-capable backing (files mode, or the adapter before its join point) it still burns one comparison", async () => {
    installOpsAccounts(null);
    const c = countingVerify();
    expect(await emailSignIn(EMAIL, PASSWORD, { verify: c.verify })).toBeNull();
    expect(c.seen).toHaveLength(1);
  });

  it("an unknown email costs about as much as a wrong password (real scrypt)", async () => {
    // CPU time, not wall-clock: the scrypt is synchronous, so the process's own CPU
    // time is the work done, and a loaded machine (other runs, load average in the
    // hundreds) stretches the wall-clock of both paths unpredictably but not the CPU
    // they burn. A real comparison is still run on both paths; nothing is stubbed (#559).
    const cost = async (email: string, password: string) => {
      const start = process.cpuUsage();
      await emailSignIn(email, password);
      const d = process.cpuUsage(start);
      return d.user + d.system;
    };
    await cost(EMAIL, "warm up the scrypt path once"); // warm
    const wrong: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      wrong.push(await cost(EMAIL, "not the password, not at all"));
      unknown.push(await cost("ghost@example.com", "not the password, not at all"));
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
    // Without the burn an unknown email would cost well under a tenth of the CPU.
    expect(median(unknown)).toBeGreaterThan(median(wrong) * 0.5);
  }, 60_000); // 13 real scrypt runs; ~2s idle
});

function post(fields: Record<string, string>): NextRequest {
  return new NextRequest("http://localhost/control/ops/enter", {
    method: "POST",
    body: new URLSearchParams(fields).toString(),
    headers: { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded" },
  });
}

function sessionCookie(res: Response): string | undefined {
  return res.headers.getSetCookie().find((c) => c.startsWith(`${OPS_SESSION_COOKIE}=`));
}

describe("POST /ops/enter with an email (ADR-0029 Deploy A)", () => {
  it("303s to /ops with a write session for the right email and password", async () => {
    const res = await POST(post({ [EMAIL_FIELD]: EMAIL, [PASSPHRASE_FIELD]: PASSWORD }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops");
    const cookie = sessionCookie(res) as string;
    const value = decodeURIComponent(cookie.slice(`${OPS_SESSION_COOKIE}=`.length).split(";")[0] as string);
    expect(value.startsWith("w1.")).toBe(true);
  });

  it("an unknown email and a wrong password get byte-identical responses after the same fixed delay", async () => {
    const run = async (fields: Record<string, string>) => {
      const start = performance.now();
      const res = await POST(post(fields));
      return { res, body: await res.text(), ms: performance.now() - start };
    };
    const wrong = await run({ [EMAIL_FIELD]: EMAIL, [PASSPHRASE_FIELD]: "not the password, not at all" });
    const unknown = await run({ [EMAIL_FIELD]: "ghost@example.com", [PASSPHRASE_FIELD]: PASSWORD });
    for (const r of [wrong, unknown]) {
      expect(r.res.status).toBe(200);
      expect(sessionCookie(r.res)).toBeUndefined();
      expect(r.body).toContain(SIGN_IN_FAILED_LINE);
      expect(r.ms).toBeGreaterThanOrEqual(SIGN_IN_FAILURE_DELAY_MS - 5);
    }
    expect(unknown.body).toBe(wrong.body);
    expect([...unknown.res.headers.entries()]).toEqual([...wrong.res.headers.entries()]);
  });

  it("the shared read-only key still works with the email left blank (Deploy B removes it)", async () => {
    const res = await POST(post({ [EMAIL_FIELD]: "", [PASSPHRASE_FIELD]: "maple ladder, quiet river at 42" }));
    expect(res.status).toBe(303);
    const cookie = sessionCookie(res) as string;
    const value = decodeURIComponent(cookie.slice(`${OPS_SESSION_COOKIE}=`.length).split(";")[0] as string);
    const verdict = checkOperatorSession(value);
    expect(verdict.ok && verdict.capability).toBe("read");
  });

  it("the shared key typed with an email is an email attempt and never a read session", async () => {
    const res = await POST(post({ [EMAIL_FIELD]: EMAIL, [PASSPHRASE_FIELD]: "maple ladder, quiet river at 42" }));
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("an email attempt counts toward the cap like every other sign-in", async () => {
    const table = fakeDb().opsSigninFailures;
    setGateStateForTests(table);
    const since = new Date(Date.now() - 60_000);
    await POST(post({ [EMAIL_FIELD]: EMAIL, [PASSPHRASE_FIELD]: PASSWORD }));
    await POST(post({ [EMAIL_FIELD]: "ghost@example.com", [PASSPHRASE_FIELD]: PASSWORD }));
    expect(await table.countSince(since)).toBe(2);
  });
});
