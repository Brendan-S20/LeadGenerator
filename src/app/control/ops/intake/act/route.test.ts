import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Issue #221: `set_pack` on `POST /ops/intake/act`, at its enforcement point.
 * These are gate tests and do not get skipped.
 *
 * THE MUTATION PROOF. A read-only OPS_TOKEN session, or no session, reaching
 * `set_pack` gets the 404 and writes nothing: the vertical stays null and no
 * ops_audit row lands. The real route runs, so the only thing between a
 * read-only session and the write is `requireWriteOperator` as the route's
 * first statement. To prove the test bites, change it to `requireOperator`
 * in `route.ts` and forge the gate: these go red.
 *
 * Files mode throughout, every store rooted in a temp directory.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined),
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

import { GET, POST } from "./route";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { BusinessFacts } from "@/lib/schemas/site";
import { loadProspectVertical, saveProspect } from "@/app/_lib/sites/store";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const SLUG = "vandenberg-roofing";
const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json");
const saved = { token: process.env.OPS_TOKEN, secret: process.env.OPS_SESSION_SIGNING_SECRET };
const ENV_DIRS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"] as const;
const savedDirs = Object.fromEntries(ENV_DIRS.map((k) => [k, process.env[k]]));

let dir: string;
let auditRows: OpsAuditEntry[];
let writeCookie: string;

function actReq(cookie: string | undefined, fields: Record<string, string>): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:3000" };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/intake/act", { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

async function post(fields: Record<string, string>, cookie: string = writeCookie): Promise<Response> {
  shared.cookie = cookie;
  return POST(actReq(cookie, fields));
}

const setPack = (pack: string, cookie = writeCookie, slug = SLUG) => ({ action: "set_pack", slug, pack, csrf: (opsCsrfToken(cookie) as string) ?? "" });
const readCookie = () => (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  dir = mkdtempSync(join(tmpdir(), "northlight-setpack-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  // A prospect with no pack: the state #221 found every new tenant in.
  await saveProspect({ slug: SLUG, facts: BusinessFacts.parse(JSON.parse(readFileSync(FIXTURE, "utf8")) as unknown) });

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
  writeCookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
  auditRows = [];
  installOpsAccounts({
    ...base,
    appendAudit: async (e) => {
      auditRows.push(e);
      await base.appendAudit(e);
    },
  });
});

afterEach(() => {
  installOpsAccounts(null);
  shared.cookie = undefined;
  rmSync(dir, { recursive: true, force: true });
  for (const k of ENV_DIRS) {
    if (savedDirs[k] === undefined) delete process.env[k];
    else process.env[k] = savedDirs[k];
  }
  if (saved.token === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = saved.token;
  if (saved.secret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = saved.secret;
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("MUTATION PROOF: set_pack is operator-only", () => {
  it("refuses a read-only OPS_TOKEN session with the 404 and writes nothing", async () => {
    const cookie = readCookie();
    await expect(post(setPack("trades_replacement", cookie), cookie)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await loadProspectVertical(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("refuses a request with no session with the 404 and writes nothing", async () => {
    shared.cookie = undefined;
    await expect(POST(actReq(undefined, { action: "set_pack", slug: SLUG, pack: "trades_replacement", csrf: "x" }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await loadProspectVertical(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("GET is the same 404", async () => {
    shared.cookie = undefined;
    await expect(GET()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("set_pack from a named write operator", () => {
  it("records a valid pack on a prospect with none, writes one ops_audit row, and lands on the prospect", async () => {
    const res = await post(setPack("trades_replacement"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?pack=set`);
    expect(await loadProspectVertical(SLUG)).toBe("trades_replacement");
    expect(auditRows).toEqual([{ operatorId: expect.any(String), action: "prospect.set_pack", target: SLUG, detail: { pack: "trades_replacement", from: null, via: "ops" } }]);
  });

  it("rejects a value that is not one of our pack ids, writing nothing and auditing nothing", async () => {
    for (const bad of ["roofing", "", "TRADES_REPLACEMENT", "trades_replacement ", "legal"]) {
      const res = await post(setPack(bad));
      expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?pack=invalid_pack`);
    }
    expect(await loadProspectVertical(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });

  it("never changes a recorded pack", async () => {
    await post(setPack("trades_replacement"));
    auditRows = [];
    const res = await post(setPack("trades_emergency"));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?pack=already_set`);
    expect(await loadProspectVertical(SLUG)).toBe("trades_replacement");
    expect(auditRows).toEqual([]);
  });

  it("refuses a slug with no prospect record", async () => {
    const res = await post(setPack("trades_replacement", writeCookie, "nobody-roofing"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/prospects/nobody-roofing?pack=no_prospect");
    expect(auditRows).toEqual([]);
  });

  it("refuses a bad CSRF token before reading a field", async () => {
    const res = await post({ ...setPack("trades_replacement"), csrf: "forged" });
    expect(res.status).toBe(400);
    expect(await loadProspectVertical(SLUG)).toBeNull();
    expect(auditRows).toEqual([]);
  });
});
