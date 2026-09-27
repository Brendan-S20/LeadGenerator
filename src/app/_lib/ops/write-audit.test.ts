import { describe, expect, it, vi } from "vitest";
import { afterResolve, recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";
import { DbError } from "@/lib/providers/db/errors";

/**
 * The shared ops_audit step for console writers (INV-28 clause 5 condition 2).
 * `thrownKind` is what lets a writer record that a step threw without copying
 * the error's message, which can carry customer data, into the ledger.
 */

describe("thrownKind: the error class, never the message", () => {
  it("names a plain Error by class only", () => {
    expect(thrownKind(new Error("failed for owner@example.test"))).toBe("Error");
  });

  it("adds a well-formed kind, as DbError carries", () => {
    expect(thrownKind(new DbError("refused", "tenants.getBySlug", {}, "owner@example.test"))).toBe("DbError.refused");
  });

  it("refuses a name or kind that is not label-shaped", () => {
    const odd = new Error("x");
    odd.name = "owner@example.test";
    expect(thrownKind(odd)).toBe("Error");
    const kinded = Object.assign(new Error("x"), { kind: "a kind with spaces" });
    expect(thrownKind(kinded)).toBe("Error");
  });

  it("labels a thrown non-Error without echoing it", () => {
    expect(thrownKind("owner@example.test")).toBe("non_error");
    expect(thrownKind({ email: "owner@example.test" })).toBe("non_error");
  });
});

describe("recordOpsAudit never throws", () => {
  it("returns true when the row lands", async () => {
    const rows: unknown[] = [];
    expect(await recordOpsAudit({ operatorId: "op-1", action: "photo.approve" }, async (e) => void rows.push(e))).toBe(true);
    expect(rows).toHaveLength(1);
  });

  it("returns false and logs action and class only when the write fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const ok = await recordOpsAudit({ operatorId: "op-1", action: "photo.approve", target: "slug/id" }, async () => {
        throw new Error("insert refused for owner@example.test");
      });
      expect(ok).toBe(false);
      expect(logged.mock.calls).toEqual([["[ops] ops_audit row not written for photo.approve: Error"]]);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("withAuditFlag", () => {
  it("leaves the path alone when the row landed", () => {
    expect(withAuditFlag("/ops/uploads?approve=promoted", true)).toBe("/ops/uploads?approve=promoted");
  });

  it("appends audit=failed with the right separator", () => {
    expect(withAuditFlag("/ops/uploads?approve=promoted", false)).toBe("/ops/uploads?approve=promoted&audit=failed");
    expect(withAuditFlag("/ops/stock", false)).toBe("/ops/stock?audit=failed");
  });
});

describe("afterResolve", () => {
  class Store {
    private removed = 0;
    async remove(): Promise<number> {
      this.removed += 1;
      return this.removed;
    }
    async count(): Promise<number> {
      return this.removed;
    }
  }

  it("fires after the named method resolves and keeps a class instance's methods and this", async () => {
    let fired = 0;
    const store = afterResolve(new Store(), "remove", () => {
      fired += 1;
    });
    expect(await store.remove()).toBe(1);
    expect(fired).toBe(1);
    expect(await store.count()).toBe(1);
    expect(fired).toBe(1);
  });

  it("does not fire when the named method throws", async () => {
    let fired = false;
    const store = afterResolve(
      {
        async remove(): Promise<void> {
          throw new Error("refused");
        },
      },
      "remove",
      () => {
        fired = true;
      },
    );
    await expect(store.remove()).rejects.toThrow("refused");
    expect(fired).toBe(false);
  });
});
