import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import { filesMagicLinkUseStore, postgresMagicLinkUseStore } from "./magic-link-use";
import { takeSlot } from "./throttle";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-throttle-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const RULE = { key: "t:k", limit: 3, windowSeconds: 3600 };
const T = new Date("2026-09-28T10:30:00Z");

describe("takeSlot", () => {
  for (const [name, make] of [
    ["files", () => filesMagicLinkUseStore(dir)],
    ["postgres (fake Db)", () => postgresMagicLinkUseStore(fakeDb())],
  ] as const) {
    it(`${name}: limit slots per window, then refused, and a new window opens`, async () => {
      const store = make();
      for (let i = 0; i < RULE.limit; i += 1) expect(await takeSlot(RULE, { now: T, store })).toEqual({ ok: true });
      // 10:30 in an hourly window: the next opens at 11:00, 1800 seconds on.
      expect(await takeSlot(RULE, { now: T, store })).toEqual({ ok: false, reason: "rate_limited", retryAfterSeconds: 1800 });
      expect(await takeSlot({ ...RULE, key: "t:other" }, { now: T, store })).toEqual({ ok: true });
      expect(await takeSlot(RULE, { now: new Date("2026-09-28T11:00:00Z"), store })).toEqual({ ok: true });
    });

    it(`${name}: racing takers never exceed the limit`, async () => {
      const store = make();
      const results = await Promise.all(Array.from({ length: 10 }, () => takeSlot(RULE, { now: T, store })));
      expect(results.filter((r) => r.ok)).toHaveLength(RULE.limit);
    });
  }

  it("fails closed with no store", async () => {
    expect(await takeSlot(RULE, { now: T, store: null })).toEqual({ ok: false, reason: "rate_limited", retryAfterSeconds: 1800 });
  });
});
