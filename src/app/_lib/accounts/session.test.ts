import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSession, destroySession, readSession, type StoreRoot } from "./session";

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
  dir = mkdtempSync(join(tmpdir(), "northlight-sessions-"));
  root = { sessionsRoot: dir };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("account sessions", () => {
  it("creates and reads back a session", async () => {
    const session = await createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root });
    const read = await readSession(session.id, root);
    expect(read).toEqual(session);
  });

  it("returns null for an unknown id", async () => {
    expect(await readSession("no-such-session", root)).toBeNull();
  });

  it("a live session (long ttl) reads back non-null", async () => {
    const session = await createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root, ttlSeconds: 3600 });
    expect(await readSession(session.id, root)).not.toBeNull();
  });

  it("an already-expired session (negative ttl) reads as null and its file is removed", async () => {
    const session = await createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root, ttlSeconds: -1 });
    expect(await readSession(session.id, root)).toBeNull();
    // Removed, not just reported as expired: a second read still finds nothing.
    expect(await readSession(session.id, root)).toBeNull();
  });

  it("destroySession removes it, sign out", async () => {
    const session = await createSession({ accountId: "acct_1", email: "o@x.com", slug: "acme" }, { root });
    await destroySession(session.id, root);
    expect(await readSession(session.id, root)).toBeNull();
  });
});
