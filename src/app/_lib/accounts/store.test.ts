import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeEmail as canonicalNormalizeEmail } from "@/lib/providers/outbound/normalize";
import { accountIdForEmail, findAccountByEmail, getOrCreateAccount, normalizeEmail, type StoreRoot } from "./store";

// The files backend's own suite: the Phase 1 layout on disk. Pinned before any
// store module loads, whatever DATA_BACKEND the run carries; the postgres
// backend's twin is ./postgres.test.ts. Restored after, for the next file.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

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

  it("is the one outbound normalization, not a second copy of it", () => {
    expect(normalizeEmail).toBe(canonicalNormalizeEmail);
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
  it("creates one account for a new email", async () => {
    const account = await getOrCreateAccount("owner@example.com", root);
    expect(account.email).toBe("owner@example.com");
    expect(await findAccountByEmail("owner@example.com", root)).toEqual(account);
  });

  it("is idempotent: a second call for the same email returns the same account", async () => {
    const first = await getOrCreateAccount("owner@example.com", root);
    const second = await getOrCreateAccount("Owner@Example.com", root);
    expect(second).toEqual(first);
  });

  it("findAccountByEmail returns null for an unknown email", async () => {
    expect(await findAccountByEmail("nobody@example.com", root)).toBeNull();
  });
});
