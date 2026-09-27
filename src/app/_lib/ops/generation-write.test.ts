import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * `applyGenerationWrite` and INV-28 clause 5 condition 2 (every console write
 * records one ops_audit row naming the operator). A regenerate supersedes the
 * served version, which takes the customer's live site down, BEFORE the fresh
 * generation runs; if that generation (or the failure clear between them)
 * throws, the supersede is still a recorded write and must be audited. The gate
 * and mutation proofs for this route are in
 * `src/app/control/ops/generation/act/route.test.ts`, unchanged.
 *
 * Files mode (pinned before the store loads), rooted at a temp directory. A
 * prospect whose facts.json is not JSON makes `requestSite` throw a SyntaxError
 * whose message quotes the file, which is exactly the kind of message the audit
 * row must never carry.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const { applyGenerationWrite, filesGenerationAdmin, postgresGenerationAdmin, GenerationWriteIncompleteError } = await import("./generation-write");
const { opsCsrfToken } = await import("./csrf");
const { OPS_SESSION_COOKIE } = await import("./gate");
const { installOpsAccounts, inMemoryOpsAccounts } = await import("./accounts-db");
const { setStoreDbForTests } = await import("@/app/_lib/data-backend");
const { fakeDb } = await import("@/lib/providers/db");
type OpsAuditEntry = import("./accounts-db").OpsAuditEntry;
type ResolvedOpsSession = import("./accounts-db").ResolvedOpsSession;
type GenerationAdmin = import("./generation-write").GenerationAdmin;
type Db = import("@/lib/providers/db").Db;

const SLUG = "alpha-roofing";
const LEAK = "owner@alpha-roofing.test";
const COOKIE = "a-session-cookie-value";
const SECRET = "z".repeat(40);
const saved = {
  secret: process.env.OPS_SESSION_SIGNING_SECRET,
  prospects: process.env.NORTHLIGHT_PROSPECTS_DIR,
  sites: process.env.NORTHLIGHT_SITES_DIR,
};

const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-09-26T00:00:00.000Z", expiresAt: "2026-09-27T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Dana Ops", secretScrypt: "x", createdAt: "2026-09-26T00:00:00.000Z", disabledAt: null },
};

let dir: string;
let roots: { prospectsRoot: string; sitesRoot: string };
let audit: OpsAuditEntry[];

function req(fields: Record<string, string>): NextRequest {
  const csrf = opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string;
  return new NextRequest("http://localhost/control/ops/generation/act", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/x-www-form-urlencoded",
      cookie: `${OPS_SESSION_COOKIE}=${COOKIE}`,
    },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

const regenerateReq = () => req({ action: "regenerate", slug: SLUG, typedSlug: SLUG });
const clearReq = () => req({ action: "clear_failed", slug: SLUG, confirm: "1" });

function installAudit(append: (e: OpsAuditEntry) => Promise<void>): void {
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: append });
}

/** A served files-mode site (the admin checks only that the two files exist). */
function serveSite(): void {
  const site = join(roots.sitesRoot, SLUG);
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "pages.json"), "{}");
  writeFileSync(join(site, "generation.json"), "{}");
}

/** A prospect whose facts are not JSON: `requestSite` throws a SyntaxError quoting it. */
function corruptProspect(): void {
  const p = join(roots.prospectsRoot, SLUG);
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "facts.json"), `{not json ${LEAK}`);
}

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-genwrite-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  process.env.NORTHLIGHT_PROSPECTS_DIR = roots.prospectsRoot;
  process.env.NORTHLIGHT_SITES_DIR = roots.sitesRoot;
  audit = [];
  installAudit(async (e) => {
    audit.push(e);
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  installOpsAccounts(null);
  setStoreDbForTests(null);
  for (const [key, value] of [
    ["OPS_SESSION_SIGNING_SECRET", saved.secret],
    ["NORTHLIGHT_PROSPECTS_DIR", saved.prospects],
    ["NORTHLIGHT_SITES_DIR", saved.sites],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("condition 2: a regenerate that superseded the served site is audited when the generation throws", () => {
  it("files mode: exactly one site.regenerate row, superseded, step generate, the error class and never its message", async () => {
    serveSite();
    corruptProspect();
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => filesGenerationAdmin(roots));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?gen=failed`);
    // The served version really is gone (archived), which is why the row is owed.
    expect(existsSync(join(roots.sitesRoot, SLUG, "pages.json"))).toBe(false);
    expect(readdirSync(join(roots.sitesRoot, SLUG, "superseded"))).toHaveLength(1);
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: { slug: SLUG, superseded: true, outcome: "threw", step: "generate", error: "SyntaxError" },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain(LEAK);
  });

  it("files mode: nothing served and no failure to clear, so a throw changed nothing and writes no row", async () => {
    corruptProspect();
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => filesGenerationAdmin(roots));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?gen=failed`);
    expect(audit).toEqual([]);
  });

  it("postgres admin: a supersede that landed, then a generation that throws, raises the incomplete error", async () => {
    corruptProspect();
    const base = fakeDb();
    setStoreDbForTests({
      ...base,
      sites: { ...base.sites, supersedeReady: async () => ({ superseded: true }), supersedeFailed: async () => ({ superseded: false }) },
    } as Db);
    const err = await postgresGenerationAdmin().regenerate(SLUG).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GenerationWriteIncompleteError);
    expect(err).toMatchObject({ superseded: true, step: "generate", errorKind: "SyntaxError" });
    expect((err as Error).message).not.toContain(LEAK);
  });

  it("postgres admin: the failure clear throwing after the supersede raises the incomplete error at clear_failed", async () => {
    const base = fakeDb();
    setStoreDbForTests({
      ...base,
      sites: {
        ...base.sites,
        supersedeReady: async () => ({ superseded: true }),
        supersedeFailed: async () => {
          throw new Error("update refused");
        },
      },
    } as Db);
    await expect(postgresGenerationAdmin().regenerate(SLUG)).rejects.toMatchObject({ name: "GenerationWriteIncompleteError", superseded: true, step: "clear_failed" });
  });

  it("postgres admin: nothing superseded and the clear throwing changed nothing, so the bare error propagates", async () => {
    const base = fakeDb();
    const bare = new Error("update refused");
    setStoreDbForTests({
      ...base,
      sites: {
        ...base.sites,
        supersedeReady: async () => ({ superseded: false }),
        supersedeFailed: async () => {
          throw bare;
        },
      },
    } as Db);
    await expect(postgresGenerationAdmin().regenerate(SLUG)).rejects.toBe(bare);
  });
});

describe("condition 2: a clear that landed is audited when a later step throws", () => {
  it("exactly one generation.clear_failed row, naming the step", async () => {
    const admin: GenerationAdmin = {
      async clearFailed() {
        throw new GenerationWriteIncompleteError(false, "cleanup", "Error");
      },
      async regenerate() {
        throw new Error("not called");
      },
    };
    const res = await applyGenerationWrite(clearReq(), GATE, () => admin);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?gen=failed`);
    expect(audit).toEqual([
      { operatorId: "op-1", action: "generation.clear_failed", target: SLUG, detail: { slug: SLUG, outcome: "threw", step: "cleanup", error: "Error" } },
    ]);
  });
});

describe("an audit-write failure never hides what the write did", () => {
  const failing = async (): Promise<void> => {
    throw new Error("ops_audit insert refused");
  };

  it("an incomplete regenerate still reports gen=failed, with audit=failed added, and does not throw", async () => {
    serveSite();
    corruptProspect();
    installAudit(failing);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyGenerationWrite(regenerateReq(), GATE, () => filesGenerationAdmin(roots));
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?gen=failed&audit=failed`);
      expect(logged.mock.calls).toEqual([["[ops] ops_audit row not written for site.regenerate: Error"]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("a completed regenerate still reports gen=regenerated, with audit=failed added", async () => {
    installAudit(failing);
    const admin: GenerationAdmin = {
      async clearFailed() {
        return { cleared: false };
      },
      async regenerate() {
        return { superseded: true, outcome: "ready" };
      },
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyGenerationWrite(regenerateReq(), GATE, () => admin);
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?gen=regenerated&audit=failed`);
    } finally {
      logged.mockRestore();
    }
  });
});
