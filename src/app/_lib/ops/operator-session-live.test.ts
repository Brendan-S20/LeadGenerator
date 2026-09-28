import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  mintOperatorSession,
  mintWriteSession,
  hashOperatorSecret,
  OPS_SESSION_COOKIE,
  OPS_SESSION_MAX_AGE_SECONDS,
  OPS_TOKEN_MIN_LENGTH,
} from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAccounts } from "./accounts-db";

/**
 * Security review 2026-09-28, M4. The three operator read routes that sit
 * outside the ops layout (the stored-site view, its media, the upload
 * thumbnails) used to admit on the cookie signature alone, so a named session
 * revoked, expired by its row or belonging to a disabled operator still read
 * them. They now make the row check every page makes (`operatorSessionIsLive`),
 * before any read: each downstream reader below is a spy, and a refused request
 * must never reach it. Sign-out revokes the row, and the cookie copy it leaves
 * behind is refused on all three.
 *
 * These are gate tests and do not get skipped.
 */

const reads = vi.hoisted(() => ({ site: 0, media: 0, thumb: 0 }));

vi.mock("@/app/_lib/ops/site-view", () => ({
  loadOpsSitePage: async (slug: string) => {
    reads.site += 1;
    return { status: "page", slug, path: "/", html: "<!doctype html><p>stored page</p>" };
  },
}));
vi.mock("@/app/_lib/ops/site-media", () => ({
  resolveOpsSiteMedia: async () => {
    reads.media += 1;
    return { kind: "object", object: { contentType: "image/webp", bytes: new Uint8Array([1, 2, 3]) } };
  },
}));
vi.mock("@/app/_lib/photos/thumbnail", () => ({
  thumbnailDeps: async () => {
    reads.thumb += 1;
    return {};
  },
  resolveThumbnail: async () => ({ kind: "object", object: { contentType: "image/webp", bytes: new Uint8Array([4, 5, 6]) } }),
}));

import { GET as siteGET } from "@/app/control/ops/prospects/[slug]/site/[[...path]]/route";
import { GET as mediaGET } from "@/app/control/ops/prospects/[slug]/site-media/[mediaId]/[file]/route";
import { GET as thumbGET } from "@/app/control/ops/uploads/[slug]/[mediaId]/route";
import { POST as signOutPOST } from "@/app/control/ops/sign-out/route";
import { operatorSessionIsLive } from "./require-operator";
import { checkOperatorSession } from "./gate";

const TOKEN = "m".repeat(OPS_TOKEN_MIN_LENGTH);
const SECRET = "w".repeat(48);
const MEDIA = "3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f";
const saved = { token: process.env.OPS_TOKEN, secret: process.env.OPS_SESSION_SIGNING_SECRET };

let accounts: OpsAccounts;
let operatorId: string;

async function writeCookie(): Promise<{ id: string; value: string }> {
  const session = await accounts.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  const value = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  return { id: session.id, value };
}

function readCookie(): string {
  return (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
}

function req(path: string, cookie: string | null, method = "GET"): NextRequest {
  return new NextRequest(`http://localhost/control${path}`, {
    method,
    headers: { host: "localhost:3000", ...(cookie === null ? {} : { cookie: `${OPS_SESSION_COOKIE}=${cookie}` }) },
  });
}

type Route = { name: string; call: (cookie: string | null) => Promise<Response>; count: () => number };

const ROUTES: Route[] = [
  {
    name: "site view",
    call: (c) => siteGET(req("/ops/prospects/acme-roofing/site", c), { params: Promise.resolve({ slug: "acme-roofing" }) }),
    count: () => reads.site,
  },
  {
    name: "site media",
    call: (c) =>
      mediaGET(req(`/ops/prospects/acme-roofing/site-media/${MEDIA}/640.webp`, c), {
        params: Promise.resolve({ slug: "acme-roofing", mediaId: MEDIA, file: "640.webp" }),
      }),
    count: () => reads.media,
  },
  {
    name: "upload thumbnail",
    call: (c) => thumbGET(req(`/ops/uploads/acme-roofing/${MEDIA}`, c), { params: Promise.resolve({ slug: "acme-roofing", mediaId: MEDIA }) }),
    count: () => reads.thumb,
  },
];

async function expectRefusedBeforeRead(route: Route, cookie: string | null): Promise<void> {
  const before = route.count();
  const res = await route.call(cookie);
  expect(res.status, route.name).toBe(404);
  expect(res.headers.get("cache-control"), route.name).toBe("no-store, private");
  expect(route.count(), `${route.name} read behind a refused session`).toBe(before);
}

async function expectAdmitted(route: Route, cookie: string): Promise<void> {
  const before = route.count();
  const res = await route.call(cookie);
  expect(res.status, route.name).toBe(200);
  expect(route.count(), route.name).toBe(before + 1);
}

beforeEach(async () => {
  reads.site = 0;
  reads.media = 0;
  reads.thumb = 0;
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  accounts = inMemoryOpsAccounts();
  const op = await accounts.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  vi.restoreAllMocks();
  if (saved.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved.token;
  if (saved.secret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved.secret;
});

describe("operator read routes check the session row (M4)", () => {
  it.each(ROUTES.map((r) => [r.name, r] as const))("%s admits a live named session and a read session", async (_n, route) => {
    await expectAdmitted(route, (await writeCookie()).value);
    await expectAdmitted(route, readCookie());
  });

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s refuses a revoked named session before any read", async (_n, route) => {
    const { id, value } = await writeCookie();
    await accounts.revokeSession(id);
    await expectRefusedBeforeRead(route, value);
  });

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s refuses a disabled operator's session before any read", async (_n, route) => {
    const { value } = await writeCookie();
    await accounts.disableOperator(operatorId);
    await expectRefusedBeforeRead(route, value);
  });

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s refuses a validly signed pointer at no row", async (_n, route) => {
    const value = (mintWriteSession({ sessionId: "00000000-0000-4000-8000-000000000000", expiresAt: new Date(Date.now() + 3600_000) }) as { value: string }).value;
    await expectRefusedBeforeRead(route, value);
  });

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s fails closed when the row cannot be read", async (_n, route) => {
    const { value } = await writeCookie();
    installOpsAccounts({ ...accounts, getLiveSession: async () => { throw new Error("db down"); } });
    await expectRefusedBeforeRead(route, value);
    installOpsAccounts(null);
    // Files mode, no backing at all: a named session cannot be confirmed.
    await expectRefusedBeforeRead(route, value);
  });

  it.each(ROUTES.map((r) => [r.name, r] as const))("%s still refuses no cookie and a tampered one", async (_n, route) => {
    await expectRefusedBeforeRead(route, null);
    const { value } = await writeCookie();
    await expectRefusedBeforeRead(route, `${value.slice(0, -1)}${value.endsWith("A") ? "B" : "A"}`);
  });

  it("operatorSessionIsLive is the page gate's own decision", async () => {
    const { id, value } = await writeCookie();
    expect(await operatorSessionIsLive(checkOperatorSession(value))).toBe(true);
    expect(await operatorSessionIsLive(checkOperatorSession(readCookie()))).toBe(true);
    await accounts.revokeSession(id);
    expect(await operatorSessionIsLive(checkOperatorSession(value))).toBe(false);
    expect(await operatorSessionIsLive({ ok: false, reason: "missing" })).toBe(false);
  });
});

describe("sign-out revokes the named session's row (M4)", () => {
  it("revokes the row and clears the cookie; a copy of the cookie is then refused on every read route", async () => {
    const { id, value } = await writeCookie();
    for (const route of ROUTES) await expectAdmitted(route, value);

    const res = await signOutPOST(req("/ops/sign-out", value, "POST"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/enter");
    expect(res.headers.getSetCookie().find((c) => c.startsWith(`${OPS_SESSION_COOKIE}=;`))).toMatch(/Max-Age=0/i);
    expect(await accounts.getLiveSession(id)).toBeNull();

    for (const route of ROUTES) await expectRefusedBeforeRead(route, value);
  });

  it("revokes only the signed-out session: another live session of the same operator keeps working", async () => {
    const a = await writeCookie();
    const b = await writeCookie();
    await signOutPOST(req("/ops/sign-out", a.value, "POST"));
    expect(await accounts.getLiveSession(a.id)).toBeNull();
    expect(await accounts.getLiveSession(b.id)).not.toBeNull();
    for (const route of ROUTES) await expectAdmitted(route, b.value);
  });

  it("a session already revoked can still sign out and clear its cookie", async () => {
    const { id, value } = await writeCookie();
    await accounts.revokeSession(id);
    const res = await signOutPOST(req("/ops/sign-out", value, "POST"));
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${OPS_SESSION_COOKIE}=;`))).toBe(true);
  });

  it("a revoke that fails still clears the cookie, and logs without the session id", async () => {
    const { id, value } = await writeCookie();
    installOpsAccounts({ ...accounts, revokeSession: async () => { throw new Error("db down"); } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await signOutPOST(req("/ops/sign-out", value, "POST"));
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${OPS_SESSION_COOKIE}=;`))).toBe(true);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]?.[0])).not.toContain(id);
  });

  it("a read session signs out with no row write", async () => {
    const revoke = vi.fn(async () => {});
    installOpsAccounts({ ...accounts, revokeSession: revoke });
    const res = await signOutPOST(req("/ops/sign-out", readCookie(), "POST"));
    expect(res.status).toBe(303);
    expect(revoke).not.toHaveBeenCalled();
  });
});
