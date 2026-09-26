import { describe, expect, it } from "vitest";
import { inMemoryOpsAccounts, type OpsAccounts } from "./accounts-db";
import { verifyOperatorSecret } from "./gate";
import { OPERATOR_PASSPHRASE_MIN_LENGTH, runOpsAccountCli, type OpsAccountCliIo } from "./ops-account-cli";

function harness(accounts: OpsAccounts, secrets: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: OpsAccountCliIo = { out: (l) => out.push(l), err: (l) => err.push(l) };
  const readSecret = async () => secrets.shift() ?? "";
  return { io, out, err, run: (argv: string[]) => runOpsAccountCli(argv, io, { accounts, readSecret }) };
}

const GOOD = "river maple, nine sharp";

describe("ops-account CLI", () => {
  it("creates an operator, storing only a scrypt hash of the typed passphrase", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["create", "Bren North"])).toBe(0);
    expect(h.out[0]).toMatch(/^created [0-9a-f-]{36}  Bren North$/);

    const op = await accounts.findOperatorByDisplayName("Bren North");
    expect(op).not.toBeNull();
    // The stored value is a scrypt hash, never the plaintext, and it verifies.
    expect((op as { secretScrypt: string }).secretScrypt.startsWith("scrypt$")).toBe(true);
    expect(h.out.join("\n")).not.toContain(GOOD);
    expect(verifyOperatorSecret(GOOD, (op as { secretScrypt: string }).secretScrypt)).toBe(true);
  });

  it("refuses a create when the two typed passphrases do not match", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, "something else entirely"]);
    expect(await h.run(["create", "Bren North"])).toBe(2);
    expect(h.err.join("\n")).toContain("did not match");
    expect(await accounts.findOperatorByDisplayName("Bren North")).toBeNull();
  });

  it("refuses a passphrase under the minimum length", async () => {
    const accounts = inMemoryOpsAccounts();
    const short = "x".repeat(OPERATOR_PASSPHRASE_MIN_LENGTH - 1);
    const h = harness(accounts, [short, short]);
    expect(await h.run(["create", "Bren North"])).toBe(2);
    expect(h.err.join("\n")).toContain(`${OPERATOR_PASSPHRASE_MIN_LENGTH}`);
  });

  it("refuses a duplicate display name", async () => {
    const accounts = inMemoryOpsAccounts();
    expect(await harness(accounts, [GOOD, GOOD]).run(["create", "Bren"])).toBe(0);
    const dup = harness(accounts, [GOOD, GOOD]);
    expect(await dup.run(["create", "bren"])).toBe(2);
    expect(dup.err.join("\n")).toContain("refused");
  });

  it("rotates an operator's passphrase to a new hash", async () => {
    const accounts = inMemoryOpsAccounts();
    await harness(accounts, [GOOD, GOOD]).run(["create", "Bren"]);
    const before = (await accounts.findOperatorByDisplayName("Bren")) as { id: string; secretScrypt: string };

    const next = "second passphrase entirely";
    const h = harness(accounts, [next, next]);
    expect(await h.run(["rotate", "Bren"])).toBe(0);
    const after = (await accounts.getOperator(before.id)) as { secretScrypt: string };
    expect(after.secretScrypt).not.toBe(before.secretScrypt);
    expect(verifyOperatorSecret(next, after.secretScrypt)).toBe(true);
    expect(verifyOperatorSecret(GOOD, after.secretScrypt)).toBe(false);
  });

  it("rotate refuses an unknown operator without reading a secret", async () => {
    const accounts = inMemoryOpsAccounts();
    const h = harness(accounts, [GOOD, GOOD]);
    expect(await h.run(["rotate", "Ghost"])).toBe(2);
    expect(h.err.join("\n")).toContain("no operator");
  });

  it("disables an operator", async () => {
    const accounts = inMemoryOpsAccounts();
    await harness(accounts, [GOOD, GOOD]).run(["create", "Bren"]);
    expect(await harness(accounts, []).run(["disable", "Bren"])).toBe(0);
    const op = await accounts.findOperatorByDisplayName("Bren");
    expect((op as { disabledAt: string | null }).disabledAt).not.toBeNull();
  });

  it("revokes a session", async () => {
    const accounts = inMemoryOpsAccounts();
    const op = await accounts.createOperator({ displayName: "Bren", secretScrypt: "scrypt$16384$8$1$a$b" });
    const session = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const h = harness(accounts, []);
    expect(await h.run(["revoke-session", session.id])).toBe(0);
    expect(await accounts.getLiveSession(session.id)).toBeNull();
  });

  it("lists operators, and prints usage for an unknown verb", async () => {
    const accounts = inMemoryOpsAccounts();
    await harness(accounts, [GOOD, GOOD]).run(["create", "Bren"]);
    const l = harness(accounts, []);
    expect(await l.run(["list"])).toBe(0);
    expect(l.out.join("\n")).toContain("Bren");

    const u = harness(accounts, []);
    expect(await u.run(["wat"])).toBe(1);
    expect(u.err.join("\n")).toContain("usage:");
  });
});
