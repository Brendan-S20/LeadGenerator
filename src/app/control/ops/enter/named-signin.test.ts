import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  inMemoryOpsAccounts,
  installOpsAccounts,
  type OpsAccounts,
} from "@/app/_lib/ops/accounts-db";
import { checkOperatorSession, hashOperatorSecret } from "@/app/_lib/ops/gate";
import { namedSignIn } from "./named-signin";

/**
 * Named-operator sign-in mints a write-capable session, and fails closed for
 * every other case. Gate tests, not skippable.
 */

const SECRET = "s".repeat(40);
const PASSPHRASE = "river maple, nine sharp here";
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let accounts: OpsAccounts;

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  accounts = inMemoryOpsAccounts();
  await accounts.createOperator({ displayName: "Bren North", secretScrypt: hashOperatorSecret(PASSPHRASE) });
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("namedSignIn", () => {
  it("mints a write-capable session for a correct name and passphrase", async () => {
    const result = await namedSignIn("Bren North", PASSPHRASE);
    expect(result).not.toBeNull();
    const value = (result as { value: string }).value;
    expect(value.startsWith("w1.")).toBe(true);
    const verdict = checkOperatorSession(value);
    expect(verdict.ok && verdict.capability).toBe("write");
  });

  it("looks the name up case-folded", async () => {
    expect(await namedSignIn("bren north", PASSPHRASE)).not.toBeNull();
  });

  it("returns null for a wrong passphrase, an unknown operator, or a disabled one", async () => {
    expect(await namedSignIn("Bren North", "not the passphrase at all")).toBeNull();
    expect(await namedSignIn("Ghost", PASSPHRASE)).toBeNull();
    const op = await accounts.findOperatorByDisplayName("Bren North");
    await accounts.disableOperator((op as { id: string }).id);
    expect(await namedSignIn("Bren North", PASSPHRASE)).toBeNull();
  });

  it("is cleanly unavailable when there is no accounts backing (files mode)", async () => {
    installOpsAccounts(null);
    expect(await namedSignIn("Bren North", PASSPHRASE)).toBeNull();
  });

  it("fails closed when the signing secret is unset, even with a correct passphrase", async () => {
    delete process.env.OPS_SESSION_SIGNING_SECRET;
    expect(await namedSignIn("Bren North", PASSPHRASE)).toBeNull();
  });
});
