import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The owner-photo write handler at its enforcement point (ADR-0022 decision 6b,
 * INV-28 clause 5 amendment). These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF (amendment condition 1, the load-bearing gate). The first
 * `describe` proves a read-only OPS_TOKEN session reaching each write verb is
 * refused and mutates nothing: the seeded photo keeps its review status and no
 * ops_audit row is written. The real route runs, so the only thing standing
 * between a read-only session and a write is `requireWriteOperator` as the route's
 * first statement. To prove the test bites, drop that check in `route.ts` (change
 * `requireWriteOperator` to `requireOperator` and feed the write path a forged
 * session): the read-only session then reaches the store and mutates the photo,
 * and this test goes red. It is reverted.
 *
 * The photo wiring is mocked so the real route -> real requireWriteOperator ->
 * real applyPhotoWrite resolve their deps from an in-memory photoWorld rather
 * than the files/postgres stores. The full promote (drops the frame, writes the
 * action_log row) is proven end to end in `src/app/_lib/ops/photo-write.test.ts`,
 * and Send photo link's refusals, recipient lock and link secrecy in
 * `src/app/_lib/ops/photo-link-send.test.ts` (issue #219).
 */

const shared = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  deps: undefined as unknown,
  // Issue #219: the link email's sender, a recorder. Nothing in this file sends mail.
  sent: [] as Array<{ to: string; template: string; data: { linkUrl?: string } }>,
}));

vi.mock("@/app/_lib/photos/email", async (original) => ({
  ...(await original<typeof import("@/app/_lib/photos/email")>()),
  transactionalPhotoEmailSender: () => ({
    async send(m: { to: string; template: string; data: { linkUrl?: string } }) {
      shared.sent.push(m);
    },
  }),
}));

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

// The wiring the console uses per request, replaced with the world's pieces.
vi.mock("@/app/_lib/photos/wiring", () => {
  const d = () => shared.deps as {
    tables: unknown;
    review: unknown;
    bytes: unknown;
    promote: unknown;
    tenant: unknown;
  };
  return {
    photoTablesFor: () => d().tables,
    reviewTablesFor: () => d().review,
    ownerBytesFor: () => d().bytes,
    promoteDepsFor: () => d().promote,
    storeTenantFacts: () => d().tenant,
    accountAddress: async () => "owner@alpha-roofing.test",
  };
});

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { POST } from "./route";
import {
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
} from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { photoWorld, sendOwnerPhotos, type PhotoWorld } from "@/app/_lib/photos/testing";
import { approvePhotos } from "@/app/_lib/photos/review";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

const SLUG = "alpha-roofing";

let world: PhotoWorld;
let accounts: OpsAccounts;
let auditRows: OpsAuditEntry[];
let writeCookie: string;
let operatorId: string;
let pendingId: string;
let approvedId: string;

function worldDeps() {
  return {
    backend: "files",
    tables: world.tables,
    review: world.review,
    bytes: world.bytes,
    promote: {
      tables: world.tables,
      review: world.review,
      bytes: world.bytes,
      sites: {
        readServed: async () => null,
        promote: async () => {
          throw new Error("no served site in this test");
        },
        recordFailure: async () => {},
      },
      prospect: async () => null,
      recipient: async () => "owner@alpha-roofing.test",
      siteLink: async (slug: string) => `https://${slug}.customerready.app/?k=v1.test`,
      email: null,
      replyTo: null,
      now: () => world.now,
    },
    tenant: world.tenant,
  };
}

function status(id: string): Promise<string | undefined> {
  return world.tables.ownerMedia.getById(SLUG, id).then((r) => r?.reviewStatus);
}

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = {
    host: "localhost:3000",
    "content-type": "application/x-www-form-urlencoded",
    origin,
  };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/uploads/act", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  world = photoWorld();
  shared.deps = worldDeps();

  const seeded = await sendOwnerPhotos(world, SLUG, ["crew", "job1_before"]);
  pendingId = seeded.ids.job1_before as string;
  approvedId = seeded.ids.crew as string;
  await approvePhotos(SLUG, [approvedId], "Seed Op", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });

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
  shared.deps = undefined;
  shared.sent = [];
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("MUTATION PROOF: a read-only session cannot reach any owner-photo write", () => {
  it("refuses approve from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    shared.cookie = readCookie;
    const before = await status(pendingId);
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "approve", slug: SLUG, id: pendingId, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await status(pendingId)).toBe(before);
    expect(auditRows).toEqual([]);
  });

  it("refuses reject from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "reject", slug: SLUG, id: pendingId, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await status(pendingId)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("refuses withdraw from an OPS_TOKEN read-only session and mutates nothing", async () => {
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    await expect(POST(actReq(readCookie, { action: "withdraw", slug: SLUG, id: approvedId, typedSlug: SLUG, csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await status(approvedId)).toBe("approved");
    expect(auditRows).toEqual([]);
  });

  it("refuses send_link from an OPS_TOKEN read-only session: no link minted, no email, no audit (issue #219)", async () => {
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    const before = JSON.stringify(world.state.requests);
    await expect(POST(actReq(readCookie, { action: "send_link", slug: SLUG, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(JSON.stringify(world.state.requests)).toBe(before);
    expect(shared.sent).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses send_link with no session at all: no link minted, no email (issue #219)", async () => {
    shared.cookie = undefined;
    const before = JSON.stringify(world.state.requests);
    await expect(POST(actReq(undefined, { action: "send_link", slug: SLUG, confirm: "1", csrf: "x" }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(JSON.stringify(world.state.requests)).toBe(before);
    expect(shared.sent).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses revoke_link from an OPS_TOKEN read-only session and revokes nothing (issue #219)", async () => {
    await world.tables.photoRequests.mint(SLUG, {
      id: "00000000-0000-4000-8000-0000000000aa",
      pack: "trades_replacement",
      accountId: (await world.tenant.subscription(SLUG)).accountId as string,
      tokenSha256: "a".repeat(64),
      createdAt: world.now.toISOString(),
      expiresAt: new Date(world.now.getTime() + 86_400_000).toISOString(),
      maxPhotos: 24,
    });
    const readCookie = (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
    shared.cookie = readCookie;
    const csrf = opsCsrfToken(readCookie) as string;
    const before = JSON.stringify(world.state.requests);
    await expect(POST(actReq(readCookie, { action: "revoke_link", slug: SLUG, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(JSON.stringify(world.state.requests)).toBe(before);
    expect(world.state.requests.some((r) => r.revokedAt === null)).toBe(true);
    expect(auditRows).toEqual([]);
  });

  it("refuses a revoked write session and mutates nothing", async () => {
    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Gone Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    await base.revokeSession(session.id);
    auditRows = [];
    installOpsAccounts({ ...base, appendAudit: async (e) => { auditRows.push(e); await base.appendAudit(e); } });
    shared.cookie = cookie;
    const csrf = opsCsrfToken(cookie) as string;
    await expect(POST(actReq(cookie, { action: "approve", slug: SLUG, id: pendingId, confirm: "1", csrf }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await status(pendingId)).toBe("pending");
    expect(auditRows).toEqual([]);
  });
});

describe("a write-capable operator, with CSRF and same-origin, can act", () => {
  it("approves a pending photo (explicit confirm) and records one photo.approve ops_audit row", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", slug: SLUG, id: pendingId, confirm: "1", csrf }));
    expect(res.status).toBe(303);
    // This world wires no email sender, so the promote refuses and the redirect
    // says so: the approval is recorded, and the photo is not reported as live.
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads?approve=no_email_sender&slot=job1_before&placed=none");
    expect(await status(pendingId)).toBe("approved");
    expect(auditRows).toEqual([{ operatorId, action: "photo.approve", target: `${SLUG}/${pendingId}`, detail: { slug: SLUG, mediaId: pendingId } }]);
  });

  it("rejects a pending photo with confirm, recording photo.reject", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "reject", slug: SLUG, id: pendingId, confirm: "1", csrf }));
    expect(res.status).toBe(303);
    expect(await status(pendingId)).toBe("rejected");
    expect(auditRows.map((r) => r.action)).toEqual(["photo.reject"]);
  });

  it("sends a photo link from the confirm page to the claimed account address only, recording photo.link_send (issue #219)", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const prior = process.env.NORTHLIGHT_REPLY_TO;
    process.env.NORTHLIGHT_REPLY_TO = "support@customerready.test";
    try {
      const res = await POST(actReq(writeCookie, { action: "send_link", slug: SLUG, confirm: "1", to: "someone@elsewhere.test", csrf }));
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/link?slug=${SLUG}&result=sent`);
      expect(shared.sent.map((m) => m.to)).toEqual(["owner@alpha-roofing.test"]);
      expect(auditRows.map((r) => [r.operatorId, r.action, r.target])).toEqual([[operatorId, "photo.link_send", SLUG]]);
      const link = shared.sent[0]!.data.linkUrl as string;
      expect(res.headers.get("location")).not.toContain(link.slice(link.lastIndexOf("/") + 1));
      expect(JSON.stringify(auditRows)).not.toContain(link);
    } finally {
      if (prior === undefined) delete process.env.NORTHLIGHT_REPLY_TO;
      else process.env.NORTHLIGHT_REPLY_TO = prior;
    }
  });

  it("withdraws an approved photo with the typed slug, recording photo.withdraw", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "withdraw", slug: SLUG, id: approvedId, typedSlug: SLUG, csrf }));
    expect(res.status).toBe(303);
    expect(await status(approvedId)).toBe("withdrawn");
    expect(auditRows.map((r) => r.action)).toEqual(["photo.withdraw"]);
  });
});

describe("the write is refused unless every control passes, and mutates nothing when refused", () => {
  it("refuses a bad CSRF token", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "approve", slug: SLUG, id: pendingId, confirm: "1", csrf: "wrong" }));
    expect(res.status).toBe(404);
    expect(await status(pendingId)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("refuses a cross-origin request", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", slug: SLUG, id: pendingId, confirm: "1", csrf }, "http://evil.example"));
    expect(res.status).toBe(404);
    expect(await status(pendingId)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("approve without the confirm does nothing and writes no audit row", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "approve", slug: SLUG, id: pendingId, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/uploads");
    expect(await status(pendingId)).toBe("pending");
    expect(auditRows).toEqual([]);
  });

  it("withdraw without the typed slug bounces to the confirm page and mutates nothing", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "withdraw", slug: SLUG, id: approvedId, csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/uploads/confirm?action=withdraw&slug=${SLUG}&id=${approvedId}`);
    expect(await status(approvedId)).toBe("approved");
    expect(auditRows).toEqual([]);
  });

  it("withdraw with the wrong typed slug also bounces and mutates nothing", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const res = await POST(actReq(writeCookie, { action: "withdraw", slug: SLUG, id: approvedId, typedSlug: "not-the-slug", csrf }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toContain("/ops/uploads/confirm?action=withdraw");
    expect(await status(approvedId)).toBe("approved");
    expect(auditRows).toEqual([]);
  });
});
