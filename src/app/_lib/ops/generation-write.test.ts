import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * `applyGenerationWrite` after ADR-0023, and INV-28 clause 5 condition 2
 * (every console write records one ops_audit row naming the operator; ADR-0024).
 *
 * The regenerate's outcomes each land on their own redirect, and exactly the
 * ones that recorded something (a swap, a discard with its spend, a first
 * generation) write one `site.regenerate` row; a refusal and an `in_progress`
 * answer write nothing. The incomplete-write contract is kept for the one
 * regenerate path that records before it can throw: a first generation clears
 * a recorded failure, then runs generate-on-request, which can throw. The
 * gate and mutation proofs for this route are in
 * `src/app/control/ops/generation/act/route.test.ts`; the orchestration's own
 * proofs in `src/app/_lib/sites/regenerate.test.ts`.
 *
 * Files mode (pinned before the store loads), rooted at a temp directory. A
 * prospect whose facts.json is not JSON makes the store throw a SyntaxError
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
const { setProviders } = await import("@/lib/providers");
const { fakeModelProvider } = await import("@/lib/providers/models/fake");
type OpsAuditEntry = import("./accounts-db").OpsAuditEntry;
type ResolvedOpsSession = import("./accounts-db").ResolvedOpsSession;
type GenerationAdmin = import("./generation-write").GenerationAdmin;
type RegenerateOutcome = import("@/app/_lib/sites/regenerate").RegenerateOutcome;
type Db = import("@/lib/providers/db").Db;

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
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
const location = (res: Response) => res.headers.get("location");
const at = (query: string) => `http://localhost:3000/ops/prospects/${SLUG}?${query}`;

function installAudit(append: (e: OpsAuditEntry) => Promise<void>): void {
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: append });
}

/** An admin whose regenerate answers `outcome`. */
function answering(outcome: RegenerateOutcome): GenerationAdmin {
  return {
    async clearFailed() {
      return { cleared: false };
    },
    async regenerate() {
      return outcome;
    },
  };
}

/** A real prospect record, from the vandenberg fixture. */
function validProspect(): void {
  const p = join(roots.prospectsRoot, SLUG);
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "facts.json"), readFileSync(join(VANDENBERG, "facts.json")));
  writeFileSync(join(p, "proof.json"), readFileSync(join(VANDENBERG, "proof.json")));
}

/** A prospect whose facts are not JSON: the store throws a SyntaxError quoting it. */
function corruptProspect(): void {
  const p = join(roots.prospectsRoot, SLUG);
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, "facts.json"), `{not json ${LEAK}`);
}

function recordedFailure(): void {
  const site = join(roots.sitesRoot, SLUG);
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, "failure.json"), JSON.stringify({ error: "QA gate failed: 1 blocker.", at: "2026-09-26T00:00:00.000Z" }));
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
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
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

describe("each regenerate outcome lands on its own result, and only a recorded one is audited", () => {
  it("promoted: one row with the spend and the notice outcome, and the redirect carries the spend", async () => {
    const res = await applyGenerationWrite(
      regenerateReq(),
      GATE,
      () => answering({ kind: "promoted", ref: "r2", createdAt: "2026-09-27T15:00:00.000Z", claimed: true, costUsd: 0.4512, ms: 61000, notice: { status: "sent" } }),
    );
    expect(res.status).toBe(303);
    expect(location(res)).toBe(at("gen=promoted&spent=0.4512&notice=sent"));
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: {
          slug: SLUG,
          outcome: "promoted",
          claimed: true,
          costUsd: 0.4512,
          ms: 61000,
          notice: "sent",
          ref: "r2",
          rebuiltAt: "2026-09-27T15:00:00.000Z",
        },
      },
    ]);
  });

  it("promoted with a failed notice: the failure code is in the row, never an address", async () => {
    const res = await applyGenerationWrite(
      regenerateReq(),
      GATE,
      () => answering({ kind: "promoted", ref: "r2", createdAt: "2026-09-27T15:00:00.000Z", claimed: true, costUsd: 0.45, ms: 1, notice: { status: "failed", error: "TypeError" } }),
    );
    expect(location(res)).toBe(at("gen=promoted&spent=0.4500&notice=failed"));
    expect(audit[0]?.detail).toMatchObject({ notice: "failed:TypeError" });
  });

  it("promoted with owner photos carried and a requested takedown: the counts on the redirect, media ids and outcomes in the row", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () =>
      answering({
        kind: "promoted",
        ref: "r2",
        createdAt: "2026-09-27T15:00:00.000Z",
        claimed: true,
        costUsd: 0.45,
        ms: 1,
        notice: { status: "sent" },
        ownerPhotosKept: ["m-1", "m-2"],
        ownerTakedown: { removed: ["m-3"], ledger: "written", notify: { rows: 1, notified: false, error: "TypeError" } },
      }),
    );
    expect(location(res)).toBe(at("gen=promoted&spent=0.4500&notice=sent&kept=2&takedown=unsent"));
    expect(audit[0]?.detail).toMatchObject({
      ownerPhotosKept: ["m-1", "m-2"],
      ownerTakedown: { removed: ["m-3"], ledger: "written", notified: false, error: "TypeError" },
    });
  });

  it("drafted (ADR-0041): an unpublished draft is a recorded write, audited with its ref and the version it was built beside", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () =>
      answering({ kind: "drafted", ref: "draft-1", basedOn: "served-1", costUsd: 0.45, ms: 1, ownerPhotosKept: ["m-1"] }),
    );
    expect(location(res)).toBe(at("gen=drafted&spent=0.4500&kept=1"));
    expect(audit[0]?.detail).toEqual({
      slug: SLUG,
      outcome: "drafted",
      costUsd: 0.45,
      ms: 1,
      draftRef: "draft-1",
      basedOn: "served-1",
      ownerPhotosKept: ["m-1"],
    });
  });

  it("discarded under ruling B1: the named reason is on the redirect", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () =>
      answering({ kind: "discarded", reason: "owner_photo_unplaceable", costUsd: 0.45, ms: 1, blockers: 2 }),
    );
    expect(location(res)).toBe(at("gen=discarded_owner_photo_unplaceable&spent=0.4500"));
    expect(audit[0]?.detail).toMatchObject({ outcome: "discarded", reason: "owner_photo_unplaceable", blockers: 2 });
  });

  it("discarded: one row with the reason and the spend", async () => {
    const res = await applyGenerationWrite(
      regenerateReq(),
      GATE,
      () => answering({ kind: "discarded", reason: "qa_failed", costUsd: 0.47, ms: 58000, blockers: 3 }),
    );
    expect(location(res)).toBe(at("gen=discarded_qa_failed&spent=0.4700"));
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: { slug: SLUG, outcome: "discarded", reason: "qa_failed", costUsd: 0.47, ms: 58000, blockers: 3 },
      },
    ]);
  });

  it("first generation: one row naming what the generation settled as", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => answering({ kind: "first_generation", clearedFailure: true, status: "pending" }));
    expect(location(res)).toBe(at("gen=first_pending"));
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: { slug: SLUG, outcome: "first_generation", clearedFailure: true, generation: "pending" },
      },
    ]);
  });

  it("a refusal writes nothing and names the reason", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => answering({ kind: "refused", reason: "no_email_sender" }));
    expect(location(res)).toBe(at("gen=refused_no_email_sender"));
    expect(audit).toEqual([]);
  });

  it("a fixture replay refusal after a build is a recorded write: one row naming the operator, the spend on the redirect (#114)", async () => {
    const res = await applyGenerationWrite(
      regenerateReq(),
      GATE,
      () => answering({ kind: "refused", reason: "fixture_replay_unchanged", recorded: { costUsd: 0, ms: 900 } }),
    );
    expect(location(res)).toBe(at("gen=refused_fixture_replay_unchanged&spent=0.0000"));
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: { slug: SLUG, outcome: "refused", reason: "fixture_replay_unchanged", recordedAs: "discarded_unchanged", costUsd: 0, ms: 900 },
      },
    ]);
  });

  it("in_progress writes nothing", async () => {
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => answering({ kind: "in_progress" }));
    expect(location(res)).toBe(at("gen=in_progress"));
    expect(audit).toEqual([]);
  });
});

describe("condition 2: a first generation that cleared a failure is audited when the generation throws", () => {
  it("postgres admin: the clear landed, then generate-on-request threw: the incomplete error, the class and never the message", async () => {
    validProspect();
    const base = fakeDb();
    setStoreDbForTests({
      ...base,
      sites: {
        ...base.sites,
        // The clear lands; the facts then go bad, so the generation's own
        // prospect read throws.
        supersedeFailed: async () => {
          corruptProspect();
          return { superseded: true };
        },
      },
    } as Db);
    const err = await postgresGenerationAdmin({}).regenerate(SLUG).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GenerationWriteIncompleteError);
    expect(err).toMatchObject({ step: "generate", errorKind: "SyntaxError" });
    expect((err as Error).message).not.toContain(LEAK);
  });

  it("the handler writes exactly one site.regenerate row for it, and reports gen=failed", async () => {
    validProspect();
    const base = fakeDb();
    setStoreDbForTests({
      ...base,
      sites: {
        ...base.sites,
        supersedeFailed: async () => {
          corruptProspect();
          return { superseded: true };
        },
      },
    } as Db);
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => postgresGenerationAdmin({}));
    expect(location(res)).toBe(at("gen=failed"));
    expect(audit).toEqual([
      {
        operatorId: "op-1",
        action: "site.regenerate",
        target: SLUG,
        detail: { slug: SLUG, outcome: "threw", clearedFailure: true, step: "generate", error: "SyntaxError" },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain(LEAK);
  });

  it("nothing cleared: a throw changed nothing, so the bare error propagates and no row is written", async () => {
    corruptProspect();
    const err = await filesGenerationAdmin(roots, {}).regenerate(SLUG).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyntaxError);
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => filesGenerationAdmin(roots, {}));
    expect(location(res)).toBe(at("gen=failed"));
    expect(audit).toEqual([]);
  });

  it("files admin, end to end: a recorded failure is cleared and a first generation runs, audited once", async () => {
    validProspect();
    recordedFailure();
    const res = await applyGenerationWrite(regenerateReq(), GATE, () => filesGenerationAdmin(roots, {}));
    expect(location(res)).toBe(at("gen=first_ready"));
    expect(existsSync(join(roots.sitesRoot, SLUG, "failure.json"))).toBe(false);
    expect(existsSync(join(roots.sitesRoot, SLUG, "generation.json"))).toBe(true);
    expect(audit.map((r) => r.detail)).toEqual([{ slug: SLUG, outcome: "first_generation", clearedFailure: true, generation: "ready" }]);
  });
});

describe("condition 2: a clear that landed is audited when a later step throws", () => {
  it("exactly one generation.clear_failed row, naming the step", async () => {
    const admin: GenerationAdmin = {
      async clearFailed() {
        throw new GenerationWriteIncompleteError("cleanup", "Error");
      },
      async regenerate() {
        throw new Error("not called");
      },
    };
    const res = await applyGenerationWrite(clearReq(), GATE, () => admin);
    expect(location(res)).toBe(at("gen=failed"));
    expect(audit).toEqual([
      { operatorId: "op-1", action: "generation.clear_failed", target: SLUG, detail: { slug: SLUG, outcome: "threw", step: "cleanup", error: "Error" } },
    ]);
  });
});

describe("an audit-write failure never hides what the write did", () => {
  const failing = async (): Promise<void> => {
    throw new Error("ops_audit insert refused");
  };

  it("an incomplete first generation still reports gen=failed, with audit=failed added, and does not throw", async () => {
    validProspect();
    const base = fakeDb();
    setStoreDbForTests({
      ...base,
      sites: {
        ...base.sites,
        supersedeFailed: async () => {
          corruptProspect();
          return { superseded: true };
        },
      },
    } as Db);
    installAudit(failing);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyGenerationWrite(regenerateReq(), GATE, () => postgresGenerationAdmin({}));
      expect(res.status).toBe(303);
      expect(location(res)).toBe(at("gen=failed&audit=failed"));
      expect(logged.mock.calls).toEqual([["[ops] ops_audit row not written for site.regenerate: Error"]]);
    } finally {
      logged.mockRestore();
    }
  });

  it("a swap still reports gen=promoted with its spend, with audit=failed added", async () => {
    installAudit(failing);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyGenerationWrite(
        regenerateReq(),
        GATE,
        () => answering({ kind: "promoted", ref: "r2", createdAt: "2026-09-27T15:00:00.000Z", claimed: false, costUsd: 0.45, ms: 1, notice: { status: "not_claimed" } }),
      );
      expect(location(res)).toBe(at("gen=promoted&spent=0.4500&notice=not_claimed&audit=failed"));
    } finally {
      logged.mockRestore();
    }
  });

  it("a discard still reports its reason and spend, with audit=failed added", async () => {
    installAudit(failing);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await applyGenerationWrite(regenerateReq(), GATE, () => answering({ kind: "discarded", reason: "stale", costUsd: 0.5, ms: 1, blockers: 0 }));
      expect(location(res)).toBe(at("gen=discarded_stale&spent=0.5000&audit=failed"));
    } finally {
      logged.mockRestore();
    }
  });
});

describe("ADR-0023 decision 8: nothing outside the db provider calls sites.supersedeReady", () => {
  const SRC = join(process.cwd(), "src");
  const PROVIDERS = join(SRC, "lib/providers") + sep;
  const SELF = join(SRC, "app/_lib/ops/generation-write.test.ts");

  function sources(d: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) out.push(...sources(path));
      else if (/\.(ts|tsx)$/.test(name)) out.push(path);
    }
    return out;
  }

  it("no call, override or reference by member access", () => {
    const offenders = sources(SRC)
      .filter((f) => !f.startsWith(PROVIDERS) && f !== SELF)
      .filter((f) => /\.supersedeReady\b|\bsupersedeReady\s*[:(]/.test(readFileSync(f, "utf8")))
      .map((f) => relative(process.cwd(), f));
    expect(offenders).toEqual([]);
  });
});
