import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountIdForEmail, findAccountByEmail, getOrCreateAccount, normalizeEmail, type StoreRoot } from "./store";

let dir: string;
let root: StoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-accounts-"));
  root = { accountsRoot: dir };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Owner@Example.COM ")).toBe("owner@example.com");
  });
});

describe("accountIdForEmail", () => {
  it("is deterministic and case/whitespace insensitive", () => {
    expect(accountIdForEmail("owner@example.com")).toBe(accountIdForEmail(" Owner@Example.com "));
  });

  it("differs for a different email", () => {
    expect(accountIdForEmail("a@example.com")).not.toBe(accountIdForEmail("b@example.com"));
  });
});

describe("getOrCreateAccount", () => {
  it("creates one account for a new email", () => {
    const account = getOrCreateAccount("owner@example.com", root);
    expect(account.email).toBe("owner@example.com");
    expect(findAccountByEmail("owner@example.com", root)).toEqual(account);
  });

  it("is idempotent: a second call for the same email returns the same account", () => {
    const first = getOrCreateAccount("owner@example.com", root);
    const second = getOrCreateAccount("Owner@Example.com", root);
    expect(second).toEqual(first);
  });

  it("findAccountByEmail returns null for an unknown email", () => {
    expect(findAccountByEmail("nobody@example.com", root)).toBeNull();
  });
});
