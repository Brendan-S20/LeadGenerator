import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkoutContextForAccount, isCheckoutSessionId, loadCheckoutContext, saveCheckoutContext, type StoreRoot } from "./checkout-context";

/** Security review 2026-09-28, M3: the session id is a URL value joined into a path, and a context is its own tenant's only. */

let dir: string;
let root: StoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-checkout-ctx-"));
  root = { checkoutContextRoot: join(dir, "checkout") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ctx = (sessionId: string, tenantSlug = "alpha-roofing") => ({ sessionId, tenantSlug, tier: "growth" as const, createdAt: "2026-09-28T00:00:00.000Z", live: false });

describe("checkout session ids", () => {
  it("accepts Stripe's and the fake's shapes only", () => {
    for (const ok of ["cs_test_a1B2", "cs_live_a1B2c3", "cs_test_fake_1abc"]) expect(isCheckoutSessionId(ok), ok).toBe(true);
    for (const bad of ["cs_test", "cs_test_", "../x", "cs_test_../../x", "cs_test_a/b", "cs_test_a%2Fb", "cs_prod_a", "CS_TEST_a", "cs_test_a.json", ""]) {
      expect(isCheckoutSessionId(bad), bad).toBe(false);
    }
  });

  it("a traversal id reads nothing outside the root and a malformed save is refused", () => {
    mkdirSync(root.checkoutContextRoot, { recursive: true });
    writeFileSync(join(dir, "secret.json"), JSON.stringify(ctx("cs_test_x", "victim")), "utf8");
    expect(loadCheckoutContext("../secret", root)).toBeNull();
    expect(() => saveCheckoutContext(ctx("../../escape"), root)).toThrow();
    expect(existsSync(join(dir, "..", "escape.json"))).toBe(false);
  });
});

describe("checkoutContextForAccount", () => {
  it("returns the context only to the tenant it was opened for", () => {
    saveCheckoutContext(ctx("cs_test_fake_alpha", "alpha-roofing"), root);
    expect(checkoutContextForAccount("cs_test_fake_alpha", "alpha-roofing", root)?.tenantSlug).toBe("alpha-roofing");
    expect(checkoutContextForAccount("cs_test_fake_alpha", "beta-plumbing", root)).toBeNull();
    expect(checkoutContextForAccount("cs_test_fake_alpha", null, root)).toBeNull();
    expect(checkoutContextForAccount("cs_test_fake_missing", "alpha-roofing", root)).toBeNull();
  });
});
