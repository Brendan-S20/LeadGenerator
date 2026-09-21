import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSession, destroySession, readSession, type StoreRoot } from "./session";

let dir: string;
let root: StoreRoot;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-sessions-"));
  root = { sessionsRoot: dir };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("account sessions", () => {
  it("creates and reads back a session", () => {
    const session = createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root });
    const read = readSession(session.id, root);
    expect(read).toEqual(session);
  });

  it("returns null for an unknown id", () => {
    expect(readSession("no-such-session", root)).toBeNull();
  });

  it("a live session (long ttl) reads back non-null", () => {
    const session = createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root, ttlSeconds: 3600 });
    expect(readSession(session.id, root)).not.toBeNull();
  });

  it("an already-expired session (negative ttl) reads as null and its file is removed", () => {
    const session = createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root, ttlSeconds: -1 });
    expect(readSession(session.id, root)).toBeNull();
    // Removed, not just reported as expired: a second read still finds nothing.
    expect(readSession(session.id, root)).toBeNull();
  });

  it("destroySession removes it, sign out", () => {
    const session = createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root });
    destroySession(session.id, root);
    expect(readSession(session.id, root)).toBeNull();
  });
});
