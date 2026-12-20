import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as storeModule from "./store";
import {
  appendSuppression,
  isSuppressed,
  readSuppressionEvents,
  suppressionGate,
  type SuppressionStoreRoot,
} from "./store";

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
let root: SuppressionStoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-suppression-"));
  root = { suppressionRoot: join(dir, "suppression") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("suppression store", async () => {
  it("answers false for an address never recorded, including on a fresh checkout with no directory", async () => {
    expect(await isSuppressed("owner@example.com", root)).toBe(false);
  });

  it("records an event and answers true for the same address afterwards", async () => {
    const event = await appendSuppression({ email: "owner@example.com", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    expect(event.email).toBe("owner@example.com");
    expect(event.reason).toBe("unsubscribe");
    expect(await isSuppressed("owner@example.com", root)).toBe(true);
    expect(await isSuppressed("someone-else@example.com", root)).toBe(false);
  });

  it("normalizes casing and surrounding whitespace on both the write and the read", async () => {
    await appendSuppression({ email: "  Owner@Example.COM \n", reason: "complaint", source: "provider_webhook" }, root);
    const [event] = await readSuppressionEvents("owner@example.com", root);
    expect(event?.email).toBe("owner@example.com");
    expect(await isSuppressed("OWNER@EXAMPLE.COM", root)).toBe(true);
    expect(await isSuppressed("\towner@example.com  ", root)).toBe(true);
  });

  it("appends a second event rather than replacing the first", async () => {
    const first = await appendSuppression({ email: "a@b.co", reason: "hard_bounce", source: "provider_webhook" }, root);
    const second = await appendSuppression({ email: "A@B.CO", reason: "operator", source: "operator_console" }, root);
    const events = await readSuppressionEvents("a@b.co", root);
    expect(events.map((e) => e.id).sort()).toEqual([first.id, second.id].sort());
  });

  it("keeps addresses out of file and directory names", async () => {
    await appendSuppression({ email: "private.person@example.com", reason: "unsubscribe", source: "one_click" }, root);
    const [addressDir] = readdirSync(root.suppressionRoot);
    expect(addressDir).toMatch(/^[0-9a-f]{64}$/);
    const [file] = readdirSync(join(root.suppressionRoot, addressDir!));
    expect(file).not.toContain("private");
    expect(file).not.toContain("example");
  });

  it("refuses a reason outside the closed enum and a free-text source", async () => {
    await expect(
      appendSuppression({ email: "a@b.co", reason: "changed_mind" as never, source: "unsubscribe_page" }, root),
    ).rejects.toThrow();
    await expect(
      appendSuppression({ email: "a@b.co", reason: "operator", source: "Called and asked, a@b.co" }, root),
    ).rejects.toThrow();
    expect(await isSuppressed("a@b.co", root)).toBe(false);
  });

  it("refuses a string that is not an address at all", async () => {
    for (const bad of ["", "   ", "no-at-sign", "@example.com", "owner@", "a b@example.com"]) {
      await expect(appendSuppression({ email: bad, reason: "operator", source: "operator_console" }, root)).rejects.toThrow();
    }
  });

  it("errs toward suppression: a torn or unreadable event file still suppresses", async () => {
    await appendSuppression({ email: "a@b.co", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    const [addressDir] = readdirSync(root.suppressionRoot);
    writeFileSync(join(root.suppressionRoot, addressDir!, "0000-torn.json"), "{ half a rec", "utf8");
    expect(await isSuppressed("a@b.co", root)).toBe(true);
  });

  it("exposes the store as an async SuppressionGate", async () => {
    const gate = suppressionGate(root);
    expect(await gate.isSuppressed("a@b.co")).toBe(false);
    await appendSuppression({ email: "a@b.co", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    expect(await gate.isSuppressed(" A@B.co ")).toBe(true);
  });
});

describe("suppression store: no mutator but append (INV-25, no delete path in application code)", async () => {
  it("exports exactly the allowlisted names, and appendSuppression is the only writer", async () => {
    // Adding an export here is a deliberate act that has to edit this list.
    // Adding a delete, update, clear or rewrite export is never allowed; the
    // pattern check below fails on one even if someone adds it to the list.
    const exported = Object.keys(storeModule).sort();
    expect(exported).toEqual(
      [
        "SUPPRESSION_RECORD_VERSION",
        "SuppressedAddress",
        "SuppressionEvent",
        "SuppressionReason",
        "SuppressionSource",
        "appendSuppression",
        "defaultSuppressionRoot",
        "isSuppressed",
        "readSuppressionEvents",
        "suppressionGate",
        "suppressionReasonsForMany",
      ].sort(),
    );
    for (const name of exported) {
      expect(name).not.toMatch(/delete|remove|update|clear|purge|unsuppress|rewrite|replace|truncate|reset|drop|unlink/i);
    }
  });
});
