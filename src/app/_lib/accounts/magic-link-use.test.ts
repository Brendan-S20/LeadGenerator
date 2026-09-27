import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db";
import {
  consumeMagicLink,
  filesMagicLinkUseStore,
  magicLinkTokenHash,
  postgresMagicLinkUseStore,
  type MagicLinkUsesTable,
} from "./magic-link-use";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-link-use-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const EXPIRES = new Date("2026-09-27T16:15:00.000Z");
const TOKEN = "1.abc.b3duZXI.c2x1Zw.MACMACMACMACMACMAC";

describe("single use, files backend", () => {
  it("the first use is ok, every later use is `used`", async () => {
    const store = filesMagicLinkUseStore(dir);
    expect(await consumeMagicLink(TOKEN, EXPIRES, store)).toEqual({ ok: true });
    expect(await consumeMagicLink(TOKEN, EXPIRES, store)).toEqual({ ok: false, reason: "used" });
    expect(await consumeMagicLink(TOKEN, EXPIRES, store)).toEqual({ ok: false, reason: "used" });
    expect(await consumeMagicLink(`${TOKEN}x`, EXPIRES, store)).toEqual({ ok: true });
  });

  it("records the token's hash, never the token", async () => {
    await consumeMagicLink(TOKEN, EXPIRES, filesMagicLinkUseStore(dir));
    const [name] = readdirSync(dir);
    expect(name).toBe(`${magicLinkTokenHash(TOKEN)}.json`);
    expect(magicLinkTokenHash(TOKEN)).toMatch(/^[0-9a-f]{64}$/);
    const body = readFileSync(join(dir, name!), "utf8");
    expect(body).not.toContain(TOKEN);
    expect(body).not.toContain("MACMAC");
    expect(JSON.parse(body)).toMatchObject({ expiresAt: EXPIRES.toISOString() });
  });

  it("concurrent uses of one token: exactly one wins", async () => {
    const store = filesMagicLinkUseStore(dir);
    const results = await Promise.all(Array.from({ length: 8 }, () => consumeMagicLink(TOKEN, EXPIRES, store)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe("single use, postgres backend", () => {
  it("fails closed when a db provider has no magicLinkUses: every sign-in refuses", async () => {
    const withoutUses = { ...fakeDb(), magicLinkUses: undefined } as unknown as Parameters<typeof postgresMagicLinkUseStore>[0];
    expect(postgresMagicLinkUseStore(withoutUses)).toBeNull();
    expect(await consumeMagicLink(TOKEN, EXPIRES, postgresMagicLinkUseStore(withoutUses))).toEqual({
      ok: false,
      reason: "single_use_unavailable",
    });
    expect(await consumeMagicLink(TOKEN, EXPIRES, null)).toEqual({ ok: false, reason: "single_use_unavailable" });
  });

  it("uses the provider's magicLinkUses.consume once it exists, passing the hash and the ISO expiry", async () => {
    const seen = new Map<string, string>();
    const table: MagicLinkUsesTable = {
      async consume(tokenHash, expiresAt) {
        if (seen.has(tokenHash)) return false;
        seen.set(tokenHash, expiresAt);
        return true;
      },
    };
    const store = postgresMagicLinkUseStore({ ...fakeDb(), magicLinkUses: table });
    expect(store).not.toBeNull();
    expect(await consumeMagicLink(TOKEN, EXPIRES, store)).toEqual({ ok: true });
    expect(await consumeMagicLink(TOKEN, EXPIRES, store)).toEqual({ ok: false, reason: "used" });
    expect([...seen.entries()]).toEqual([[magicLinkTokenHash(TOKEN), EXPIRES.toISOString()]]);
  });

  it("a store that throws propagates, so the route signs nobody in", async () => {
    const store = postgresMagicLinkUseStore({
      magicLinkUses: {
        async consume() {
          throw new Error("db down");
        },
      },
    });
    await expect(consumeMagicLink(TOKEN, EXPIRES, store)).rejects.toThrow("db down");
  });
});
