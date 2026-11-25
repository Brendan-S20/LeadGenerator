import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The generation write handler at its enforcement point (ADR-0022 decision 6c,
 * INV-28 clause 5 amendment). These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF (amendment condition 1, the load-bearing gate). The first
 * `describe` proves a read-only OPS_TOKEN session reaching each write verb is
 * refused and mutates nothing: the served version keeps its bytes, a recorded
 * failure stays, and no ops_audit row is written. The real route runs, so the
 * only thing between a read-only session and a write is `requireWriteOperator`
 * as the route's first statement. To prove the test bites, drop that check in
 * `route.ts` (change `requireWriteOperator` to `requireOperator` and feed the
 * write path a forged session): the read-only session then reaches the store and
 * regenerates (a candidate built, a discard or a swap recorded, an audit row)
 * or clears, and these go red. It is reverted.
 *
 * Files mode throughout (the default), with the store rooted at a temp directory
 * through `NORTHLIGHT_PROSPECTS_DIR`/`NORTHLIGHT_SITES_DIR`, so the real default
 * generation admin and the real `requestSite` both run against it. The model
 * provider is a fixture replay (no key), as `generate.ts` uses in dev.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { maxDuration, POST } from "./route";
import {
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
} from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { installLifecycleLedger, recordingLedger } from "@/app/_lib/ops/customer-write";
import { emptySubscription, overwriteSubscription } from "@/app/_lib/billing/store";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import {
  readFailure,
  readServedSite,
  readStoredSite,
  saveProspect,
  writeFailure,
  writeStoredSite,
  type GenerationRecord,
  type StoreRoots,
} from "@/app/_lib/sites/store";
import { requestSite } from "@/app/_lib/sites/generate";
import { promoteOwnerPhotos, type PromoteDeps } from "@/app/_lib/photos/promote";

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;
const savedProspects = process.env.NORTHLIGHT_PROSPECTS_DIR;
const savedSites = process.env.NORTHLIGHT_SITES_DIR;

let dir: string;
let roots: StoreRoots;
let accounts: OpsAccounts;
let auditRows: OpsAuditEntry[];
let writeCookie: string;
let operatorId: string;

function fixtureProvider(): void {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

async function seedProspect(slug: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
  await saveProspect({ slug, facts, proof }, roots);
}

function fakeGeneration(): GenerationRecord {
  return {
    channel: "fixture-replay",
    costUsd: 0,
    ms: 1,
    startedAt: "2026-09-26T00:00:00.000Z",
    finishedAt: "2026-09-26T00:00:01.000Z",
    qa: { passed: true, metrics: { words: 10, readingGrade: 6, sections: 3 }, findings: [] },
  };
}

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3000",
    "content-type": "application/x-www-form-urlencoded",
    origin,
  };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/generation/act", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

const readCookieValue = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-genwrite-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
  process.env.NORTHLIGHT_PROSPECTS_DIR = roots.prospectsRoot;
  process.env.NORTHLIGHT_SITES_DIR = roots.sitesRoot;
  fixtureProvider();

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  const session = await base.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  accounts = { ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } };
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  shared.cookie = undefined;
  rmSync(dir, { recursive: true, force: true });
  const restore = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  restore("OPS_TOKEN", savedToken);
  restore("OPS_SESSION_SIGNING_SECRET", savedSecret);
  restore("NORTHLIGHT_PROSPECTS_DIR", savedProspects);
  restore("NORTHLIGHT_SITES_DIR", savedSites);
  // Re-pin, never restore, between tests: restoring here would hand every
  // later test the caller's DATA_BACKEND (postgres in a live shell).
  process.env.DATA_BACKEND = "files";
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

/** The action of every audit row for a given action label, so an assertion is
 * scoped to what it means, never a positional "latest". */
const auditActions = () => auditRows.map((r) => r.action);
const auditFor = (action: string) => auditRows.filter((r) => r.action === action);

describe("MUTATION PROOF: a read-only session cannot reach any generation write", () => {
  it("refuses regenerate from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const slug = "readonly-regen-roofing";
    await seedProspect(slug);
    const first = await requestSite(slug, { roots });
    expect(first.status).toBe("ready");
    const before = await readServedSite(slug, roots);

    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "regenerate", slug, typedSlug: slug, csrf }))).rejects.toThrow("NEXT_NOT_FOUND");

    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(existsSync(join(roots.sitesRoot, slug, "superseded"))).toBe(false);
    expect(existsSync(join(roots.sitesRoot, slug, "regenerate-discard.json"))).toBe(false);
    expect(auditRows).toEqual([]);
  });

  it("refuses clear_failed from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const slug = "readonly-clear-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "QA gate failed: 1 blocker.", at: "2026-09-26T00:00:00.000Z" }, roots);

    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "clear_failed", slug, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");

    expect(await readFailure(slug, roots)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses a revoked write session and mutates nothing", async () => {
    const slug = "revoked-regen-roofing";
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const before = await readServedSite(slug, roots);

    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Gone Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    await base.revokeSession(session.id);
    auditRows = [];
    installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } });
    shared.cookie = cookie;
    const csrf = opsCsrfToken(cookie) as string;
    await expect(POST(actReq(cookie, { action: "regenerate", slug, typedSlug: slug, csrf }))).rejects.toThrow("NEXT_NOT_FOUND");

    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(existsSync(join(roots.sitesRoot, slug, "regenerate-discard.json"))).toBe(false);
    expect(auditRows).toEqual([]);
  });
});

describe("a write-capable operator, with CSRF and same-origin, can act", () => {
  it("regenerates with the typed slug: an identical candidate is discarded as unchanged, the live site untouched, one row", async () => {
    const slug = "ok-regen-roofing";
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const before = await readServedSite(slug, roots);

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "regenerate", slug, typedSlug: slug, csrf }));
    expect(res.status).toBe(303);
    // The fixture replay rebuilds the same bytes, so there is nothing to swap.
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=discarded_unchanged&spent=0.0000`);

    // ADR-0023: the served version never came down, and the discard is not a failure.
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(existsSync(join(roots.sitesRoot, slug, "superseded"))).toBe(false);
    expect(existsSync(join(roots.sitesRoot, slug, "regenerate-discard.json"))).toBe(true);
    expect(await readFailure(slug, roots)).toBeNull();
    expect(auditFor("site.regenerate")).toEqual([
      {
        operatorId,
        action: "site.regenerate",
        target: slug,
        detail: { slug, outcome: "discarded", reason: "unchanged", costUsd: 0, ms: expect.any(Number), blockers: 0 },
      },
    ]);
  });

  it("regenerates with the typed slug: a candidate that differs and passes is swapped in, the old version archived", async () => {
    const slug = "swap-regen-roofing";
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const before = await readServedSite(slug, roots);
    // Sunday's hours change on record, so the rebuilt contact page differs.
    const record = JSON.parse(readFileSync(join(roots.prospectsRoot, slug, "facts.json"), "utf8")) as { hours: Record<string, string> };
    record.hours.sun = "by appointment";
    writeFileSync(join(roots.prospectsRoot, slug, "facts.json"), JSON.stringify(record));

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "regenerate", slug, typedSlug: slug, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=promoted&spent=0.0000&notice=not_claimed`);
    const after = await readServedSite(slug, roots);
    expect(after?.ref).not.toBe(before?.ref);
    expect(readdirSync(join(roots.sitesRoot, slug, "superseded"))).toHaveLength(1);
    expect(auditFor("site.regenerate")).toEqual([
      {
        operatorId,
        action: "site.regenerate",
        target: slug,
        detail: {
          slug,
          outcome: "promoted",
          claimed: false,
          costUsd: 0,
          ms: expect.any(Number),
          notice: "not_claimed",
          ref: after?.ref,
          rebuiltAt: expect.any(String),
        },
      },
    ]);
  });

  it("the route may run for 300 seconds, so a regenerate can wait for its candidate (ADR-0023)", () => {
    expect(maxDuration).toBe(300);
  });

  it("clears a stuck qa_failed generation with the plain confirm and records generation.clear_failed", async () => {
    const slug = "ok-clear-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "QA gate failed: 1 blocker.", at: "2026-09-26T00:00:00.000Z" }, roots);

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "clear_failed", slug, confirm: "1", csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=cleared`);

    expect(await readFailure(slug, roots)).toBeNull();
    expect(auditFor("generation.clear_failed")).toEqual([
      { operatorId, action: "generation.clear_failed", target: slug, detail: { slug } },
    ]);
  });

  it("clear_failed makes the tenant eligible to generate again", async () => {
    const slug = "eligible-again-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "QA gate failed: 1 blocker.", at: "2026-09-26T00:00:00.000Z" }, roots);
    // While the failure stands, the request path serves the failure, not a site.
    expect((await requestSite(slug, { roots })).status).toBe("failed");

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    await POST(actReq(writeCookie, { action: "clear_failed", slug, confirm: "1", csrf }));

    // Now it generates: no failure, no ready row, so the next request runs one.
    expect((await requestSite(slug, { roots })).status).toBe("ready");
  });
});

describe("the write is refused unless every control passes, and mutates nothing when refused", () => {
  it("refuses a bad CSRF token", async () => {
    const slug = "badcsrf-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "x", at: "2026-09-26T00:00:00.000Z" }, roots);
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "clear_failed", slug, confirm: "1", csrf: "wrong" }));
    expect(res.status).toBe(404);
    expect(await readFailure(slug, roots)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses a cross-origin request", async () => {
    const slug = "crossorigin-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "x", at: "2026-09-26T00:00:00.000Z" }, roots);
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "clear_failed", slug, confirm: "1", csrf }, "http://evil.example"));
    expect(res.status).toBe(404);
    expect(await readFailure(slug, roots)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("regenerate without the typed slug bounces to the confirm page and mutates nothing", async () => {
    const slug = "notyped-roofing";
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const before = await readServedSite(slug, roots);
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "regenerate", slug, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/generation/confirm?action=regenerate&slug=${slug}`);
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(existsSync(join(roots.sitesRoot, slug, "superseded"))).toBe(false);
    expect(auditRows).toEqual([]);
  });

  it("regenerate with the wrong typed slug also bounces and mutates nothing", async () => {
    const slug = "wrongtyped-roofing";
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const before = await readServedSite(slug, roots);
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "regenerate", slug, typedSlug: "not-the-slug", csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/ops/generation/confirm?action=regenerate");
    expect((await readServedSite(slug, roots))?.ref).toBe(before?.ref);
    expect(auditRows).toEqual([]);
  });

  it("clear_failed without the confirm bounces to the confirm page and mutates nothing", async () => {
    const slug = "noconfirm-roofing";
    await seedProspect(slug);
    await writeFailure(slug, { error: "x", at: "2026-09-26T00:00:00.000Z" }, roots);
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "clear_failed", slug, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/generation/confirm?action=clear_failed&slug=${slug}`);
    expect(await readFailure(slug, roots)).not.toBeNull();
    expect(auditRows).toEqual([]);
  });
});

describe("regenerate rebuilds from the facts, not the stored inputs: a pre-inputs site is fixed, and the promote's no_inputs guard is unchanged", () => {
  it("a pre-inputs served site regenerates into an inputs-carrying site", async () => {
    const slug = "preinputs-roofing";
    await seedProspect(slug);
    // A served site stored WITHOUT inputs, the old (pre-inputs) shape: the promote
    // refuses to rebuild it, and regenerating it is the documented fix. The
    // tenant is unclaimed, so nothing needs pinning; a claimed one refuses
    // no_inputs (src/app/_lib/sites/regenerate.test.ts).
    await writeStoredSite(slug, { pages: { "/": "<html><title>Old</title></html>" }, generation: fakeGeneration() }, roots);
    expect((await readServedSite(slug, roots))?.inputs).toBeNull();

    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "regenerate", slug, typedSlug: slug, csrf }));
    expect(res.status).toBe(303);
    // The fresh generation stored inputs, so the served site is no longer pre-inputs.
    expect((await readServedSite(slug, roots))?.inputs).not.toBeNull();
    expect(auditFor("site.regenerate")).toHaveLength(1);
  });

  it("the promote still refuses no_inputs for a pre-inputs served site (unchanged)", async () => {
    // Independent of the handler: proves regenerate did not loosen the promote's
    // own guard. Minimal deps so the preflight reaches the no_inputs check.
    const deps = {
      tables: {} as never,
      review: {} as never,
      bytes: {} as never,
      sites: {
        readServed: async () => ({ ref: "r", pages: {}, generation: fakeGeneration(), inputs: null }),
        promote: async () => ({ outcome: "stale" as const }),
        recordFailure: async () => {},
      },
      prospect: async () => null,
      recipient: async () => "owner@example.test",
      siteLink: async () => "https://preinputs-roofing.customerready.app/?k=v1.test",
      email: { send: async () => {} },
      replyTo: "reply@example.test",
    } satisfies PromoteDeps;
    const outcome = await promoteOwnerPhotos("preinputs-roofing", deps);
    expect(outcome).toEqual({ kind: "refused", reason: "no_inputs", detail: expect.any(String) });
  });
});

/**
 * Compliance condition G2 through the real route: a `site_rebuilt` notice that
 * failed after a swap is re-sent from the pinned composer and the stored
 * `rebuiltAt`, without regenerating, only while that version is served. The
 * ledger is the reference ledger over the same in-memory accounts the route
 * audits to, seeded with the regenerate's own promoted row.
 */
describe("G2: re-send a failed site_rebuilt notice (resend_notice)", () => {
  const REBUILT_AT = "2026-09-20T15:00:00.000Z";
  const saved: Record<string, string | undefined> = {};
  const KEYS = ["NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_OUTBOX_DIR", "NORTHLIGHT_REPLY_TO", "PREVIEW_SHARE_SECRET"] as const;
  let outbox: string;

  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
    outbox = join(dir, "outbox");
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    process.env.NORTHLIGHT_OUTBOX_DIR = outbox;
    process.env.NORTHLIGHT_REPLY_TO = "help@customerready.example";
    process.env.PREVIEW_SHARE_SECRET = "p".repeat(40);
  });

  afterEach(() => {
    installLifecycleLedger(null);
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  /** A served, claimed tenant whose regenerate swapped `ref` in and failed its notice. */
  async function owedTenant(slug: string, ref?: string): Promise<{ servedRef: string }> {
    await seedProspect(slug);
    await requestSite(slug, { roots });
    const served = await readServedSite(slug, roots);
    await overwriteSubscription({ ...emptySubscription(slug), state: "active", ownerEmail: `owner@${slug}.example`, activeSessionId: "cs_test_fake_g2" });
    const recording = recordingLedger(accounts);
    installOpsAccounts(recording.accounts);
    installLifecycleLedger(recording.ledger);
    await recording.accounts.appendAudit({
      operatorId,
      action: "site.regenerate",
      target: slug,
      detail: { slug, outcome: "promoted", claimed: true, costUsd: 0.45, ms: 1, notice: "failed:SmtpError", ref: ref ?? served?.ref, rebuiltAt: REBUILT_AT },
    });
    auditRows.length = 0;
    return { servedRef: served?.ref as string };
  }

  const outboxMessages = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => f.endsWith(".json"))
          .map((f) => JSON.parse(readFileSync(join(outbox, f), "utf8")) as { to: string; template: string; data: Record<string, unknown> })
      : [];

  it("MUTATION PROOF: a read-only session cannot re-send, and nothing is sent or recorded", async () => {
    const slug = "readonly-notice-roofing";
    await owedTenant(slug);
    const readCookie = readCookieValue();
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "resend_notice", slug, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(outboxMessages()).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("without the plain confirm it bounces to the confirm page and sends nothing", async () => {
    const slug = "bounce-notice-roofing";
    await owedTenant(slug);
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "resend_notice", slug, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/generation/confirm?action=resend_notice&slug=${slug}`);
    expect(outboxMessages()).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("re-sends the pinned notice dated from the stored rebuiltAt, writes one row, regenerates nothing, and the debt clears", async () => {
    const slug = "resend-notice-roofing";
    const { servedRef } = await owedTenant(slug);
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "resend_notice", slug, confirm: "1", csrf }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=notice_resent&notice=sent`);
    const messages = outboxMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ to: `owner@${slug}.example`, template: "site_rebuilt" });
    expect(String(messages[0]?.data.text)).toContain("website on Sunday, September 20.");
    // No regenerate: the served version is the one the notice describes.
    expect((await readServedSite(slug, roots))?.ref).toBe(servedRef);
    expect(existsSync(join(roots.sitesRoot, slug, "superseded"))).toBe(false);
    expect(auditRows).toEqual([
      {
        operatorId,
        action: "site.rebuilt_notice",
        target: slug,
        detail: { slug, ref: servedRef, rebuiltAt: REBUILT_AT, notice: "sent", resend: true },
      },
    ]);
    const again = await POST(actReq(writeCookie, { action: "resend_notice", slug, confirm: "1", csrf }));
    expect(again.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=notice_refused_nothing_owed`);
    expect(outboxMessages()).toHaveLength(1);
  });

  it("refuses not_served when the version the notice describes is no longer served, and sends nothing", async () => {
    const slug = "stale-notice-roofing";
    await owedTenant(slug, "a-version-since-replaced");
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "resend_notice", slug, confirm: "1", csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${slug}?gen=notice_refused_not_served`);
    expect(outboxMessages()).toEqual([]);
    expect(auditRows).toEqual([]);
  });
});
