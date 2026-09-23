import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as storeModule from "./store";
import {
  appendSuppression,
  isSuppressed,
  readSuppressionEvents,
  suppressionGate,
  type SuppressionStoreRoot,
} from "./store";

let dir: string;
let root: SuppressionStoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-suppression-"));
  root = { suppressionRoot: join(dir, "suppression") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("suppression store", () => {
  it("answers false for an address never recorded, including on a fresh checkout with no directory", () => {
    expect(isSuppressed("owner@example.com", root)).toBe(false);
  });

  it("records an event and answers true for the same address afterwards", () => {
    const event = appendSuppression({ email: "owner@example.com", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    expect(event.email).toBe("owner@example.com");
    expect(event.reason).toBe("unsubscribe");
    expect(isSuppressed("owner@example.com", root)).toBe(true);
    expect(isSuppressed("someone-else@example.com", root)).toBe(false);
  });

  it("normalizes casing and surrounding whitespace on both the write and the read", () => {
    appendSuppression({ email: "  Owner@Example.COM \n", reason: "complaint", source: "provider_webhook" }, root);
    const [event] = readSuppressionEvents("owner@example.com", root);
    expect(event?.email).toBe("owner@example.com");
    expect(isSuppressed("OWNER@EXAMPLE.COM", root)).toBe(true);
    expect(isSuppressed("\towner@example.com  ", root)).toBe(true);
  });

  it("appends a second event rather than replacing the first", () => {
    const first = appendSuppression({ email: "a@b.co", reason: "hard_bounce", source: "provider_webhook" }, root);
    const second = appendSuppression({ email: "A@B.CO", reason: "operator", source: "operator_console" }, root);
    const events = readSuppressionEvents("a@b.co", root);
    expect(events.map((e) => e.id).sort()).toEqual([first.id, second.id].sort());
  });

  it("keeps addresses out of file and directory names", () => {
    appendSuppression({ email: "private.person@example.com", reason: "unsubscribe", source: "one_click" }, root);
    const [addressDir] = readdirSync(root.suppressionRoot);
    expect(addressDir).toMatch(/^[0-9a-f]{64}$/);
    const [file] = readdirSync(join(root.suppressionRoot, addressDir!));
    expect(file).not.toContain("private");
    expect(file).not.toContain("example");
  });

  it("refuses a reason outside the closed enum and a free-text source", () => {
    expect(() =>
      appendSuppression({ email: "a@b.co", reason: "changed_mind" as never, source: "unsubscribe_page" }, root),
    ).toThrow();
    expect(() => appendSuppression({ email: "a@b.co", reason: "operator", source: "Called and asked, a@b.co" }, root)).toThrow();
    expect(isSuppressed("a@b.co", root)).toBe(false);
  });

  it("refuses a string that is not an address at all", () => {
    for (const bad of ["", "   ", "no-at-sign", "@example.com", "owner@", "a b@example.com"]) {
      expect(() => appendSuppression({ email: bad, reason: "operator", source: "operator_console" }, root)).toThrow();
    }
  });

  it("errs toward suppression: a torn or unreadable event file still suppresses", () => {
    appendSuppression({ email: "a@b.co", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    const [addressDir] = readdirSync(root.suppressionRoot);
    writeFileSync(join(root.suppressionRoot, addressDir!, "0000-torn.json"), "{ half a rec", "utf8");
    expect(isSuppressed("a@b.co", root)).toBe(true);
  });

  it("exposes the store as an async SuppressionGate", async () => {
    const gate = suppressionGate(root);
    expect(await gate.isSuppressed("a@b.co")).toBe(false);
    appendSuppression({ email: "a@b.co", reason: "unsubscribe", source: "unsubscribe_page" }, root);
    expect(await gate.isSuppressed(" A@B.co ")).toBe(true);
  });
});

describe("suppression store: no mutator but append (INV-25, no delete path in application code)", () => {
  it("exports exactly the allowlisted names, and appendSuppression is the only writer", () => {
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
      ].sort(),
    );
    for (const name of exported) {
      expect(name).not.toMatch(/delete|remove|update|clear|purge|unsuppress|rewrite|replace|truncate|reset|drop|unlink/i);
    }
  });
});
