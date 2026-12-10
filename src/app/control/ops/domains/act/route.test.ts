import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The operator domain write handler at its enforcement point (issue #100,
 * INV-28 clause 5 amendment 2026-10-28). These are gate tests and do not get
 * skipped.
 *
 * THE MUTATION PROOF. The first `describe` proves a read-only OPS_TOKEN
 * session reaching Check again or Remove is refused and changes nothing: the
 * row keeps its state, Vercel (the fake provider) still holds the domain, and
 * no tenant_domain_events or ops_audit row is written. The real route runs, so
 * the only thing between a read-only session and the write is
 * `requireWriteOperator` as the route's first statement. Swap it for
 * `requireOperator` and feed the writer a forged session, and this goes red.
 */

const shared = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  deps: undefined as unknown,
}));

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

vi.mock("@/app/_lib/ops/domain-wiring", () => ({ opsDomainDeps: () => shared.deps }));

import { GET, POST } from "./route";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry } from "@/app/_lib/ops/accounts-db";
import { fakeDb } from "@/lib/providers/db/fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { DomainProviderError, fakeDomainProvider, type FakeDomainProvider } from "@/lib/providers/domains";
import type { TenantDomainEvent, TenantDomainsTable } from "@/lib/providers/db";
import { CHECK_LIMIT_PER_HOUR, type DomainDeps } from "@/app/_lib/domains/owner";

const TOKEN = "o".repeat(32);
const SECRET = "z".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

const SLUG = "alpha-roofing";
const DOMAIN = "alpharoofing.com";
const NOW = new Date("2026-10-28T15:00:00.000Z");

let table: TenantDomainsTable;
let provider: FakeDomainProvider;
let events: TenantDomainEvent[];
let auditRows: OpsAuditEntry[];
let writeCookie: string;
let operatorId: string;

function deps(overrides: Partial<DomainDeps> = {}): DomainDeps {
  return { table, provider, now: () => NOW, ...overrides };
}

function actReq(cookie: string | undefined, fields: Record<string, string>, origin = "http://localhost:3000"): NextRequest {
  const headers: Record<string, string> = { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", origin };
  if (cookie !== undefined) headers.cookie = `${OPS_SESSION_COOKIE}=${cookie}`;
  return new NextRequest("http://localhost/control/ops/domains/act", { method: "POST", headers, body: new URLSearchParams(fields).toString() });
}

function readOnlyCookie(): string {
  return (mintOperatorSession({ env: { OPS_TOKEN: TOKEN } }) as { value: string }).value;
}

beforeEach(async () => {
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  const db = fakeDb();
  await ensureTenant(SLUG, db);
  events = [];
  table = {
    ...db.tenantDomains,
    logEvent: async (slug, event) => {
      events.push(event);
      await db.tenantDomains.logEvent(slug, event);
    },
  };
  provider = fakeDomainProvider();
  await table.insert(SLUG, DOMAIN, NOW);
  const attached = await provider.attach(DOMAIN);
  await table.updateState(SLUG, DOMAIN, { status: attached.status, records: attached.records, ssl: attached.ssl, at: NOW });
  shared.deps = deps();

  const base = inMemoryOpsAccounts();
  const op = await base.createOperator({ displayName: "Dana Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  const session = await base.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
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
  shared.deps = undefined;
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("MUTATION PROOF: a read-only session cannot reach a domain write", () => {
  it("refuses Check again from an OPS_TOKEN session: no Vercel call, no event, no audit row", async () => {
    const cookie = readOnlyCookie();
    shared.cookie = cookie;
    provider.setStatus(DOMAIN, "verified");
    await expect(POST(actReq(cookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(cookie) as string }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect((await table.getForTenant(SLUG))?.status).toBe("pending");
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses Remove from an OPS_TOKEN session, typed domain and all: Vercel keeps it, the row stays", async () => {
    const cookie = readOnlyCookie();
    shared.cookie = cookie;
    await expect(
      POST(actReq(cookie, { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf: opsCsrfToken(cookie) as string })),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(provider.has(DOMAIN)).toBe(true);
    expect(await table.getForTenant(SLUG)).not.toBeNull();
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses a revoked write session", async () => {
    const base = inMemoryOpsAccounts();
    const op = await base.createOperator({ displayName: "Gone Ops", secretScrypt: hashOperatorSecret("river maple nine here") });
    const session = await base.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as { value: string }).value;
    await base.revokeSession(session.id);
    installOpsAccounts(base);
    shared.cookie = cookie;
    await expect(
      POST(actReq(cookie, { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf: opsCsrfToken(cookie) as string })),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(provider.has(DOMAIN)).toBe(true);
    expect(events).toEqual([]);
  });

  it("GET is the 404 for a read-only session and a refusal for a write session", async () => {
    shared.cookie = readOnlyCookie();
    await expect(GET()).rejects.toThrow("NEXT_NOT_FOUND");
    shared.cookie = writeCookie;
    expect((await GET()).status).toBe(404);
  });
});

describe("Check again, write-capable operator", () => {
  it("asks Vercel, stores status, SSL, records and verified_at, logs a check event and one ops_audit row", async () => {
    shared.cookie = writeCookie;
    provider.setStatus(DOMAIN, "verified");
    provider.setSsl(DOMAIN, "issued");
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=checked#domain");
    const row = await table.getForTenant(SLUG);
    expect(row).toMatchObject({ status: "verified", ssl: "issued", verifiedAt: NOW.toISOString(), lastCheckedAt: NOW.toISOString() });
    expect(row?.records.length).toBeGreaterThan(0);
    expect(events).toEqual([{ domain: DOMAIN, action: "check", actor: `operator:${operatorId}`, result: "verified", at: NOW }]);
    expect(auditRows).toEqual([{ operatorId, action: "domain.check", target: SLUG, detail: { host: DOMAIN, result: "checked" } }]);
  });

  it("returns to the tenant's page when sent from it", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, from: "prospect", csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/prospects/${SLUG}?domain=checked#domain`);
  });

  it("shares the owner's hourly limit: after 30 checks by anyone, Vercel is not asked and nothing is written", async () => {
    shared.cookie = writeCookie;
    for (let i = 0; i < CHECK_LIMIT_PER_HOUR; i += 1) {
      await table.logEvent(SLUG, { domain: DOMAIN, action: "check", actor: "acct_owner", result: "pending", at: NOW });
    }
    events = [];
    provider.setStatus(DOMAIN, "verified");
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=rate_limited#domain");
    expect((await table.getForTenant(SLUG))?.status).toBe("pending");
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("a Vercel failure changes nothing, logs the error event and audits it", async () => {
    shared.cookie = writeCookie;
    shared.deps = deps({
      provider: { ...provider, check: async () => Promise.reject(new DomainProviderError("unavailable", "domains.check", "down")) },
    });
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=provider#domain");
    expect(events.map((e) => e.result)).toEqual(["error_unavailable"]);
    expect(auditRows.map((r) => r.detail)).toEqual([{ host: DOMAIN, result: "provider" }]);
  });
});

describe("Remove, write-capable operator", () => {
  it("with the typed domain: Vercel lets go, the row goes, an operator_remove event and one ops_audit row", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, typedDomain: ` ${DOMAIN.toUpperCase()} `, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=removed#domain");
    expect(provider.has(DOMAIN)).toBe(false);
    expect(await table.getForTenant(SLUG)).toBeNull();
    expect(events).toEqual([{ domain: DOMAIN, action: "operator_remove", actor: `operator:${operatorId}`, result: "removed", at: NOW }]);
    expect(auditRows).toEqual([{ operatorId, action: "domain.remove", target: SLUG, detail: { host: DOMAIN, result: "removed" } }]);
  });

  it("without the typed domain bounces to the confirm page and changes nothing", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/domains/confirm?slug=${SLUG}`);
    expect(provider.has(DOMAIN)).toBe(true);
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("with a different domain typed bounces too, keeping the prospect return", async () => {
    shared.cookie = writeCookie;
    const res = await POST(
      actReq(writeCookie, { action: "remove", slug: SLUG, from: "prospect", typedDomain: "other.com", csrf: opsCsrfToken(writeCookie) as string }),
    );
    expect(res.headers.get("location")).toBe(`http://localhost:3000/ops/domains/confirm?slug=${SLUG}&from=prospect`);
    expect(provider.has(DOMAIN)).toBe(true);
    expect(await table.getForTenant(SLUG)).not.toBeNull();
  });

  it("if Vercel refuses, the row stays, the error event is logged and audited", async () => {
    shared.cookie = writeCookie;
    shared.deps = deps({
      provider: { ...provider, remove: async () => Promise.reject(new DomainProviderError("unavailable", "domains.remove", "down")) },
    });
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=provider#domain");
    expect(await table.getForTenant(SLUG)).not.toBeNull();
    expect(events.map((e) => [e.action, e.result])).toEqual([["operator_remove", "error_unavailable"]]);
    expect(auditRows.map((r) => r.action)).toEqual(["domain.remove"]);
  });

  it("a tenant with no domain is told so, and nothing is written", async () => {
    shared.cookie = writeCookie;
    await table.remove(SLUG, DOMAIN);
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=none#domain");
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("without the postgres backend, nothing is written", async () => {
    shared.cookie = writeCookie;
    shared.deps = deps({ table: null });
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toBe("http://localhost:3000/ops/businesses/domains?domain=unsupported#domain");
    expect(auditRows).toEqual([]);
  });
});

describe("refused unless every control passes, with nothing changed", () => {
  it("refuses a bad CSRF token", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf: "wrong" }));
    expect(res.status).toBe(404);
    expect(provider.has(DOMAIN)).toBe(true);
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });

  it("refuses a cross-origin request", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, csrf: opsCsrfToken(writeCookie) as string }, "http://evil.example"));
    expect(res.status).toBe(404);
    expect(events).toEqual([]);
  });

  it("refuses an unknown action or a malformed slug", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    expect((await POST(actReq(writeCookie, { action: "attach", slug: SLUG, csrf }))).status).toBe(404);
    expect((await POST(actReq(writeCookie, { action: "check", slug: "../x", csrf }))).status).toBe(404);
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  });
});

describe("refused at the form boundary, with nothing changed (issue #100)", () => {
  const untouched = async () => {
    expect(provider.has(DOMAIN)).toBe(true);
    expect(await table.getForTenant(SLUG)).not.toBeNull();
    expect(events).toEqual([]);
    expect(auditRows).toEqual([]);
  };

  const raw = (headers: Record<string, string>, body: string): NextRequest =>
    new NextRequest("http://localhost/control/ops/domains/act", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie: `${OPS_SESSION_COOKIE}=${writeCookie}`, ...headers },
      body,
    });

  it("refuses a body that is not a urlencoded form, even with a valid token inside it", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const fields = { action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf };
    expect((await POST(raw({ "content-type": "application/json" }, JSON.stringify(fields)))).status).toBe(404);
    expect((await POST(raw({ "content-type": "text/plain" }, new URLSearchParams(fields).toString()))).status).toBe(404);
    expect((await POST(raw({}, new URLSearchParams(fields).toString()))).status).toBe(404);
    await untouched();
  });

  it("refuses an oversized form, declared or actual", async () => {
    shared.cookie = writeCookie;
    const csrf = opsCsrfToken(writeCookie) as string;
    const padded = new URLSearchParams({ action: "remove", slug: SLUG, typedDomain: DOMAIN, csrf, pad: "x".repeat(5000) }).toString();
    expect((await POST(raw({ "content-type": "application/x-www-form-urlencoded" }, padded))).status).toBe(404);
    expect((await POST(raw({ "content-type": "application/x-www-form-urlencoded", "content-length": "99999" }, "action=check"))).status).toBe(404);
    await untouched();
  });

  it("refuses a missing token, a token minted for another session, and a request with no cookie", async () => {
    shared.cookie = writeCookie;
    const fields = { action: "remove", slug: SLUG, typedDomain: DOMAIN };
    expect((await POST(actReq(writeCookie, fields))).status).toBe(404);
    expect((await POST(actReq(writeCookie, { ...fields, csrf: "" }))).status).toBe(404);
    const otherCookie = (mintWriteSession({ sessionId: "00000000-0000-4000-8000-000000000001", expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) }) as { value: string }).value;
    expect((await POST(actReq(writeCookie, { ...fields, csrf: opsCsrfToken(otherCookie) as string }))).status).toBe(404);
    shared.cookie = undefined;
    await expect(POST(actReq(undefined, { ...fields, csrf: opsCsrfToken(writeCookie) as string }))).rejects.toThrow("NEXT_NOT_FOUND");
    await untouched();
  });

  it("an unrecognized return target goes to the domains list, never to a caller-chosen path", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "check", slug: SLUG, from: "//evil.example/x", csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toMatch(/^http:\/\/localhost:3000\/ops\/businesses\/domains\?domain=/);
  });

  it("accepts the typed domain in any case with surrounding spaces, and only then removes", async () => {
    shared.cookie = writeCookie;
    const res = await POST(actReq(writeCookie, { action: "remove", slug: SLUG, typedDomain: `  ${DOMAIN.toUpperCase()} `, csrf: opsCsrfToken(writeCookie) as string }));
    expect(res.headers.get("location")).toContain("domain=removed");
    expect(provider.has(DOMAIN)).toBe(false);
  });
});
