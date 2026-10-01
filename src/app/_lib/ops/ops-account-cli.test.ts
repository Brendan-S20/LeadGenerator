import { describe, expect, it } from "vitest";
import { inMemoryOpsAccounts, type OpsAccounts } from "./accounts-db";
import { verifyOperatorSecret } from "./gate";
import { OPERATOR_PASSWORD_MIN_LENGTH } from "./operator-password";
import { runOpsAccountCli, type OpsAccountCliIo } from "./ops-account-cli";

function harness(accounts: OpsAccounts, secrets: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const prompts: string[] = [];
  const io: OpsAccountCliIo = { out: (l) => out.push(l), err: (l) => err.push(l) };
  const readSecret = async (prompt: string) => {
    prompts.push(prompt);
    return secrets.shift() ?? "";
  };
  return { io, out, err, prompts, run: (argv: string[]) => runOpsAccountCli(argv, io, { accounts, readSecret }) };
}

const GOOD = "river maple, nine sharp turns";
const NEXT = "second password, quite different";
const EMAIL = "bren@example.com";

async function seeded() {
  const accounts = inMemoryOpsAccounts();
  expect(await harness(accounts, [GOOD, GOOD]).run(["create", "--email", EMAIL, "Bren"])).toBe(0);
  const op = (await accounts.findOperatorByEmail(EMAIL)) as { id: string; secretScrypt: string };
  return { accounts, op };
}

/** Every line the CLI printed, joined, for "no secret ever printed" checks. */
const printed = (h: { out: string[]; err: string[] }) => [...h.out, ...h.err].join("\n");

describe("ops-account CLI (ADR-0029 Deploy A)", () => {
  it("create --email stores the normalized email and only a scrypt hash of the typed password", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["create", "--email", "  Bren@Example.COM ", "Bren North"])).toBe(0);
    expect(h.out[0]).toMatch(/^created [0-9a-f-]{36}  Bren North  bren@example\.com$/);
    expect(h.prompts).toEqual(["New password: ", "Confirm password: "]);

    const op = await accounts.findOperatorByEmail(EMAIL);
    expect(op?.displayName).toBe("Bren North");
    expect(op?.passwordChangedAt).not.toBeNull();
    expect(op?.secretScrypt.startsWith("scrypt$")).toBe(true);
    expect(verifyOperatorSecret(GOOD, op?.secretScrypt ?? "")).toBe(true);
    expect(printed(h)).not.toContain(GOOD);
  });

  it("the flag may come after the name", async () => {
    const accounts = inMemoryOpsAccounts();
    expect(await harness(accounts, [GOOD, GOOD]).run(["create", "Bren", "--email", EMAIL])).toBe(0);
    expect((await accounts.findOperatorByEmail(EMAIL))?.displayName).toBe("Bren");
  });

  it("create without --email is refused before any password is read: an operator with no email cannot sign in after Deploy B", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["create", "Bren"])).toBe(1);
    expect(h.err.join("\n")).toContain("--email");
    expect(h.prompts).toEqual([]);
    expect(await accounts.listOperators()).toEqual([]);
  });

  it("refuses a malformed email before any password is read", async () => {
    const accounts = inMemoryOpsAccounts();
    for (const bad of ["bren", "bren@", "@example.com", "a b@example.com", "bren@example"]) {
      const h = harness(accounts, [GOOD, GOOD]);
      expect(await h.run(["create", "--email", bad, "Bren"]), bad).toBe(1);
      expect(h.prompts).toEqual([]);
    }
  });

  it("refuses a create when the two typed passwords do not match", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, "something else entirely, really"]);
    expect(await h.run(["create", "--email", EMAIL, "Bren"])).toBe(2);
    expect(h.err.join("\n")).toContain("did not match");
    expect(await accounts.findOperatorByEmail(EMAIL)).toBeNull();
  });

  it("applies the NIST rules at the prompt, before asking for the confirm", async () => {
    const cases: Array<[string, string]> = [
      ["x".repeat(OPERATOR_PASSWORD_MIN_LENGTH - 1), `${OPERATOR_PASSWORD_MIN_LENGTH}`],
      ["y".repeat(129), "128"],
      ["1qaz2wsx3edc4rfv", "common"],
      ["my bren password is long", "email"],
      ["customerready all the way", "customerready"],
    ];
    for (const [password, says] of cases) {
      const accounts = inMemoryOpsAccounts();
      const h = harness(accounts, [password, password]);
      expect(await h.run(["create", "--email", EMAIL, "Bren"]), password).toBe(2);
      expect(h.err.join("\n"), password).toContain(says);
      expect(h.prompts, password).toEqual(["New password: "]);
      expect(printed(h), password).not.toContain(password);
      expect(await accounts.listOperators()).toEqual([]);
    }
  });

  it("refuses a duplicate email and a duplicate display name", async () => {
    const { accounts } = await seeded();
    const dupEmail = harness(accounts, [GOOD, GOOD]);
    expect(await dupEmail.run(["create", "--email", "BREN@example.com", "Someone"])).toBe(2);
    expect(dupEmail.err.join("\n")).toContain("refused");
    const dupName = harness(accounts, [GOOD, GOOD]);
    expect(await dupName.run(["create", "--email", "other@example.com", "bren"])).toBe(2);
  });

  it("set-email gives an existing operator an email and a new password, and revokes their sessions", async () => {
    const accounts = inMemoryOpsAccounts();
    const legacy = await accounts.createOperator({ displayName: "Brendan", secretScrypt: "scrypt$16384$8$1$a$b" });
    const session = await accounts.insertWriteSession({ operatorId: legacy.id, expiresAt: new Date(Date.now() + 3_600_000) });

    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["set-email", "--email", EMAIL, "Brendan"])).toBe(0);
    expect(h.out.join("\n")).toContain(`email set ${legacy.id}  Brendan  ${EMAIL}`);
    expect(h.out.join("\n")).toContain("1 session revoked");

    const op = await accounts.findOperatorByEmail(EMAIL);
    expect(op?.id).toBe(legacy.id);
    expect(op?.passwordChangedAt).not.toBeNull();
    expect(verifyOperatorSecret(GOOD, op?.secretScrypt ?? "")).toBe(true);
    expect(await accounts.getLiveSession(session.id)).toBeNull();
    expect(printed(h)).not.toContain(GOOD);
  });

  it("set-email refuses an unknown operator without reading a password, and needs --email", async () => {
    const accounts = inMemoryOpsAccounts();
    const unknown = harness(accounts, [GOOD, GOOD]);
    expect(await unknown.run(["set-email", "--email", EMAIL, "Ghost"])).toBe(2);
    expect(unknown.err.join("\n")).toContain("no operator");
    expect(unknown.prompts).toEqual([]);
    const missing = harness(accounts, [GOOD, GOOD]);
    expect(await missing.run(["set-email", "Ghost"])).toBe(1);
  });

  it("rotate --email sets a new password and revokes every session of that operator", async () => {
    const { accounts, op } = await seeded();
    const s1 = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3_600_000) });
    const s2 = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3_600_000) });
    const before = (await accounts.getOperatorCredential(op.id))?.passwordChangedAt;

    const h = harness(accounts, [NEXT, NEXT]);
    expect(await h.run(["rotate", "--email", "BREN@example.com"])).toBe(0);
    expect(h.out.join("\n")).toContain("2 sessions revoked");
    const after = (await accounts.getOperator(op.id)) as { secretScrypt: string };
    expect(verifyOperatorSecret(NEXT, after.secretScrypt)).toBe(true);
    expect(verifyOperatorSecret(GOOD, after.secretScrypt)).toBe(false);
    expect(await accounts.getLiveSession(s1.id)).toBeNull();
    expect(await accounts.getLiveSession(s2.id)).toBeNull();
    expect((await accounts.getOperatorCredential(op.id))?.passwordChangedAt).not.toBe(before ?? "unset");
  });

  it("rotate by display name still works for a legacy operator, under the new rules", async () => {
    const accounts = inMemoryOpsAccounts();
    const legacy = await accounts.createOperator({ displayName: "Bren", secretScrypt: "scrypt$16384$8$1$a$b" });
    const h = harness(accounts, [NEXT, NEXT]);
    expect(await h.run(["rotate", "Bren"])).toBe(0);
    expect(verifyOperatorSecret(NEXT, ((await accounts.getOperator(legacy.id)) as { secretScrypt: string }).secretScrypt)).toBe(true);
    const short = harness(accounts, ["only twelve!", "only twelve!"]);
    expect(await short.run(["rotate", "Bren"])).toBe(2);
  });

  it("rotate refuses an unknown operator without reading a secret", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["rotate", "--email", "ghost@example.com"])).toBe(2);
    expect(h.err.join("\n")).toContain("no operator");
    expect(h.prompts).toEqual([]);
  });

  it("disables an operator by email or by name, revoking their sessions", async () => {
    const { accounts, op } = await seeded();
    const s = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3_600_000) });
    expect(await harness(accounts, []).run(["disable", "--email", EMAIL])).toBe(0);
    expect(((await accounts.getOperator(op.id)) as { disabledAt: string | null }).disabledAt).not.toBeNull();
    expect(await accounts.getLiveSession(s.id)).toBeNull();

    const other = await accounts.createOperator({ displayName: "Other", secretScrypt: "scrypt$16384$8$1$a$b" });
    expect(await harness(accounts, []).run(["disable", "Other"])).toBe(0);
    expect(((await accounts.getOperator(other.id)) as { disabledAt: string | null }).disabledAt).not.toBeNull();
  });

  it("revokes a session", async () => {
    const accounts = inMemoryOpsAccounts();
    const op = await accounts.createOperator({ displayName: "Bren", secretScrypt: "scrypt$16384$8$1$a$b" });
    const session = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const h = harness(accounts, []);
    expect(await h.run(["revoke-session", session.id])).toBe(0);
    expect(await accounts.getLiveSession(session.id)).toBeNull();
  });

  it("lists operators with their email, and prints usage for an unknown verb", async () => {
    const { accounts } = await seeded();
    await accounts.createOperator({ displayName: "Legacy", secretScrypt: "scrypt$16384$8$1$a$b" });
    const l = harness(accounts, []);
    expect(await l.run(["list"])).toBe(0);
    expect(l.out.join("\n")).toContain(`Bren  ${EMAIL}  (active)`);
    expect(l.out.join("\n")).toContain("Legacy  (no email)  (active)");

    const u = harness(accounts, []);
    expect(await u.run(["wat"])).toBe(1);
    expect(u.err.join("\n")).toContain("usage:");
    expect(u.err.join("\n")).toContain("set-email");
  });

  it("the email verbs report the backend unavailable when it has no email methods yet (the adapter join point)", async () => {
    const full = inMemoryOpsAccounts();
    const { findOperatorByEmail: _f, getOperatorCredential: _g, createEmailOperator: _c, setOperatorEmail: _s, setOperatorPassword: _p, revokeOperatorSessions: _r, ...plain } = full;
    for (const argv of [["create", "--email", EMAIL, "Bren"], ["set-email", "--email", EMAIL, "Bren"], ["rotate", "--email", EMAIL]]) {
      const h = harness(plain, [GOOD, GOOD]);
      expect(await h.run(argv), argv.join(" ")).toBe(4);
      expect(h.err.join("\n")).toContain("unavailable");
      expect(h.prompts).toEqual([]);
    }
  });
});
