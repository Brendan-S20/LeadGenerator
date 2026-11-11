import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { applyPublishWrite, defaultPublishWriteDeps, PUBLISH_AUDIT, type PublishWriteDeps } from "./publish-write";
import { opsCsrfToken } from "./csrf";
import { hashOperatorSecret, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { OPS_INDEX_APPROVER_ID_ENV } from "@/app/_lib/indexing/approver";
import type { IndexApproveOutcome, IndexRevokeOutcome, IndexRevokeReason } from "@/app/_lib/indexing/approve";

/**
 * Issue #41: Approve indexing and Revoke indexing on the publishing write
 * path. The verbs themselves are stubbed; what is proven here is the
 * approver gate (Brendan's operator id only), the confirm, the redirect, the
 * audit row (who, when, action, page list) and the argument each stub
 * receives. The revoke a Take offline carries lives in `unpublishTenant`
 * (publish.test.ts and the act route test), not here.
 */

const SLUG = "alpha-roofing";
const SECRET = "z".repeat(40);
const AT = new Date("2026-11-10T20:00:00.000Z");
const saved = process.env.OPS_SESSION_SIGNING_SECRET;
const savedApprover = process.env[OPS_INDEX_APPROVER_ID_ENV];

let gate: ResolvedOpsSession;
let cookie: string;
let auditRows: OpsAuditEntry[];

beforeEach(async () => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  const base = inMemoryOpsAccounts();
  const operator = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: operator.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  gate = { session, operator };
  cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); } });
  // This operator is the configured approver unless a test says otherwise.
  process.env[OPS_INDEX_APPROVER_ID_ENV] = operator.id;
});

afterEach(() => {
  installOpsAccounts(null);
  if (saved === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved;
  if (savedApprover === undefined) delete process.env[OPS_INDEX_APPROVER_ID_ENV];
  else process.env[OPS_INDEX_APPROVER_ID_ENV] = savedApprover;
});

function req(fields: Record<string, string>): NextRequest {
  return new NextRequest("http://localhost/control/ops/publishing/act", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${cookie}` },
    body: new URLSearchParams({ csrf: opsCsrfToken(cookie) as string, slug: SLUG, ...fields }).toString(),
  });
}

const location = (res: Response) => {
  const u = new URL(res.headers.get("location") ?? "http://x/");
  return u.pathname + u.search;
};

interface Calls {
  approve: Array<[string, string]>;
  revoke: Array<[string, string, IndexRevokeReason]>;
}

function deps(patch: Partial<PublishWriteDeps> & { approveOutcome?: IndexApproveOutcome; revokeOutcome?: IndexRevokeOutcome }): PublishWriteDeps & { calls: Calls } {
  const calls: Calls = { approve: [], revoke: [] };
  return {
    ...defaultPublishWriteDeps,
    approveIndex: async (slug, actor) => {
      calls.approve.push([slug, actor]);
      return patch.approveOutcome ?? { ok: true, paths: ["/", "/about"], at: AT.toISOString() };
    },
    revokeIndex: async (slug, actor, reason) => {
      calls.revoke.push([slug, actor, reason]);
      return patch.revokeOutcome ?? "revoked";
    },
    unpublish: async () => "unpublished",
    closeRequests: async () => 0,
    now: () => AT,
    ...patch,
    calls,
  };
}

describe("approve_indexing", () => {
  it("with the typed slug: approves as operator:<id>, one audit row with the page list, redirect to the approval screen", async () => {
    const d = deps({});
    const res = await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, d);
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`/ops/indexing/${SLUG}?idx=approved`);
    expect(d.calls.approve).toEqual([[SLUG, `operator:${gate.operator.id}`]]);
    expect(auditRows).toEqual([
      expect.objectContaining({
        operatorId: gate.operator.id,
        action: PUBLISH_AUDIT.indexApprove,
        target: SLUG,
        detail: { slug: SLUG, action: "approve", outcome: "approved", paths: ["/", "/about"], at: AT.toISOString() },
      }),
    ]);
  });

  it("a typed slug that does not match writes nothing and says so", async () => {
    const d = deps({});
    const res = await applyPublishWrite(req({ action: "approve_indexing", typedSlug: "alpha-roofin" }), gate, d);
    expect(location(res)).toBe(`/ops/indexing/${SLUG}?idx=confirm_mismatch`);
    expect(d.calls.approve).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("a refusal (QA blocked) is audited with its reason and rules and shown by code", async () => {
    const d = deps({ approveOutcome: { ok: false, reason: "qa_blocked", rules: ["INV-9"] } });
    const res = await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, d);
    expect(location(res)).toBe(`/ops/indexing/${SLUG}?idx=refused_qa_blocked`);
    expect(auditRows[0]?.detail).toEqual({ slug: SLUG, action: "approve", outcome: "refused", reason: "qa_blocked", rules: ["INV-9"] });
  });

  it("Brendan only: another write operator, or no configured approver, is the 404 and nothing runs; revoke still works for them", async () => {
    const other = deps({});
    process.env[OPS_INDEX_APPROVER_ID_ENV] = "someone-else";
    expect((await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, other)).status).toBe(404);
    delete process.env[OPS_INDEX_APPROVER_ID_ENV];
    expect((await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, other)).status).toBe(404);
    process.env[OPS_INDEX_APPROVER_ID_ENV] = " ";
    expect((await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, other)).status).toBe(404);
    expect(other.calls.approve).toEqual([]);
    expect(auditRows).toEqual([]);
    expect(location(await applyPublishWrite(req({ action: "revoke_indexing" }), gate, other))).toBe(`/ops/indexing/${SLUG}?idx=revoked`);
    expect(other.calls.revoke).toHaveLength(1);
    // The dependency form of the gate, for a caller that resolves the approver itself.
    const injected = deps({ approver: () => false });
    expect((await applyPublishWrite(req({ action: "approve_indexing", typedSlug: SLUG }), gate, injected)).status).toBe(404);
  });

  it("a cross-origin post or a bad token is the 404 and nothing runs", async () => {
    const d = deps({});
    const bad = new NextRequest("http://localhost/control/ops/publishing/act", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${cookie}` },
      body: new URLSearchParams({ csrf: opsCsrfToken(cookie) as string, slug: SLUG, action: "approve_indexing", typedSlug: SLUG }).toString(),
    });
    expect((await applyPublishWrite(bad, gate, d)).status).toBe(404);
    expect(d.calls.approve).toEqual([]);
  });
});

describe("revoke_indexing", () => {
  it("is one click, no typed slug: revokes with reason operator, one audit row, redirect", async () => {
    const d = deps({});
    const res = await applyPublishWrite(req({ action: "revoke_indexing" }), gate, d);
    expect(location(res)).toBe(`/ops/indexing/${SLUG}?idx=revoked`);
    expect(d.calls.revoke).toEqual([[SLUG, `operator:${gate.operator.id}`, "operator"]]);
    expect(auditRows).toEqual([
      expect.objectContaining({ action: PUBLISH_AUDIT.indexRevoke, target: SLUG, detail: { slug: SLUG, action: "revoke", outcome: "revoked", reason: "operator" } }),
    ]);
  });

  it("a site that was not approved changes nothing and records nothing; a failed write says so and is audited", async () => {
    const none = deps({ revokeOutcome: "not_approved" });
    expect(location(await applyPublishWrite(req({ action: "revoke_indexing" }), gate, none))).toBe(`/ops/indexing/${SLUG}?idx=not_approved`);
    expect(auditRows).toEqual([]);
    const failed = deps({ revokeOutcome: "failed" });
    expect(location(await applyPublishWrite(req({ action: "revoke_indexing" }), gate, failed))).toBe(`/ops/indexing/${SLUG}?idx=revoke_failed`);
    expect(auditRows[0]?.detail).toMatchObject({ outcome: "failed" });
  });
});

describe("take_offline", () => {
  it("leaves the revoke to unpublishTenant and records what it reported in the audit row; not_run when it never reported", async () => {
    const d = deps({});
    const res = await applyPublishWrite(req({ action: "take_offline", cause: "owner_takedown_request", typedSlug: SLUG }), gate, d);
    expect(location(res)).toBe(`/ops/prospects/${SLUG}?pub=offline_owner_takedown_request`);
    expect(d.calls.revoke).toEqual([]);
    expect(auditRows[0]?.detail).toEqual({ slug: SLUG, cause: "owner_takedown_request", outcome: "unpublished", requestsClosed: 0, indexRevoked: "not_run" });

    for (const reported of ["revoked", "failed"] as const) {
      auditRows = [];
      const reporting = deps({
        unpublish: async (_slug, _cause, _actor, onIndexRevoke) => {
          onIndexRevoke?.(reported);
          return "unpublished";
        },
      });
      await applyPublishWrite(req({ action: "take_offline", cause: "operator_hold", typedSlug: SLUG }), gate, reporting);
      expect(auditRows[0]?.detail).toMatchObject({ cause: "operator_hold", indexRevoked: reported });
    }
  });
});
