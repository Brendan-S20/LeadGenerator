import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { BusinessFacts } from "@/lib/schemas/site";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { ProspectRecord } from "@/app/_lib/sites/store";
import { opsCsrfToken } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { applyIntakeWrite, type IntakeWriteDeps } from "./intake-write";
import type { IntakeProspectDeps } from "./intake-prospect";
import type { InterestRow } from "./interest";
import { recordingLedger } from "./customer-write";
import { triageByKey } from "./request-inbox";

/**
 * Issue #170: the Requests inbox's triage acts on `POST /ops/intake/act`.
 * Each writes one ops_audit row and nothing else; the inbox reads the state
 * back from those rows (ADR-0065). An Other business request (#240) can be
 * researched, linked and closed, and Create refuses it with nothing written.
 * Made-up TEST data only; nothing leaves the process.
 */

const COOKIE = "a-session-cookie-value";
const SECRET = "y".repeat(40);
const GATE: ResolvedOpsSession = {
  session: { id: "sess-1", operatorId: "op-1", createdAt: "2026-11-16T00:00:00.000Z", expiresAt: "2026-11-17T00:00:00.000Z", revokedAt: null },
  operator: { id: "op-1", displayName: "Test Operator", secretScrypt: "x", createdAt: "2026-11-16T00:00:00.000Z", disabledAt: null },
};

const TRADE: StoredIntake = {
  id: "11111111-0000-4000-8000-000000000001",
  error: null,
  submittedAt: "2026-11-16T14:00:00.000Z",
  businessName: "Test Harbor Plumbing",
  trade: "plumbing",
  website: null,
  ownerName: "Test Owner",
  email: "owner@harbor.test",
  phone: "6165550100",
  acceptsTexts: false,
  city: "Holland",
  state: "MI",
  towns: [],
  services: ["Drain cleaning"],
  hours: "8 to 5",
  emergency: "no",
  license: null,
  notes: null,
  consentEmail: true,
} as StoredIntake;

const OTHER: StoredIntake = {
  ...TRADE,
  id: "11111111-0000-4000-8000-000000000002",
  businessName: "Test Paws Grooming",
  trade: "other: Dog grooming and nail trims" as StoredIntake["trade"],
  phone: "6165550101",
} as StoredIntake;

const INTEREST: InterestRow = { file: "2026-11-15-test.json", businessName: "Test Lakeside Bakery", email: "bake@lakeside.test", submittedAt: "2026-11-15T10:00:00.000Z", error: null };

const BUSINESS: ProspectRecord = {
  slug: "test-harbor-plumbing",
  facts: BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-000000000001", legalName: "Test Harbor Plumbing", displayName: "Test Harbor Plumbing", phone: "(616) 555-0100", city: "Holland" }),
};

let store: Map<string, ProspectRecord>;
let audit: OpsAuditEntry[];

function prospectDeps(): IntakeProspectDeps {
  return {
    reader: { listForOps: async () => [TRADE, OTHER] },
    load: async (slug) => store.get(slug) ?? null,
    save: async (record) => void store.set(record.slug, record),
    vertical: async () => null,
    setVertical: async () => undefined,
    newId: () => "00000000-0000-4000-8000-000000000042",
  };
}

function deps(): IntakeWriteDeps {
  return {
    prospect: prospectDeps(),
    link: { prospectExists: async (slug) => store.has(slug), link: async () => "https://x.test" },
    sender: () => null,
    replyTo: () => null,
    approved: false,
    cookie: () => COOKIE,
    interest: async () => [INTEREST],
  };
}

function req(fields: Record<string, string>): NextRequest {
  const csrf = opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: SECRET }) as string;
  return new NextRequest("http://localhost/control/ops/intake/act", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${COOKIE}` },
    body: new URLSearchParams({ ...fields, csrf }).toString(),
  });
}

const location = (res: Response) => res.headers.get("location") ?? "";

beforeEach(() => {
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  store = new Map([[BUSINESS.slug, BUSINESS]]);
  audit = [];
  installOpsAccounts({ ...inMemoryOpsAccounts(), appendAudit: async (e) => void audit.push(e) });
});

afterEach(() => {
  delete process.env.OPS_SESSION_SIGNING_SECRET;
  installOpsAccounts(null);
});

describe("triage acts on /ops/intake/act (issue #170)", () => {
  it("Research writes one row naming the request and the operator, and nothing else", async () => {
    const res = await applyIntakeWrite(req({ action: "request_research", request: `start:${TRADE.id}` }), GATE, deps());
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`http://localhost:3000/ops/requests?triage=research&filter=all#req-start-${TRADE.id}`);
    expect(audit).toEqual([{ operatorId: "op-1", action: "request.research", target: `start:${TRADE.id}`, detail: { by: "Test Operator" } }]);
    expect(store.size).toBe(1);
  });

  it("Link names a business we hold; a slug with no record is refused with nothing written", async () => {
    const ok = await applyIntakeWrite(req({ action: "request_link", request: `start:${TRADE.id}`, slug: BUSINESS.slug }), GATE, deps());
    expect(location(ok)).toContain("triage=link");
    expect(audit).toEqual([{ operatorId: "op-1", action: "request.link", target: `start:${TRADE.id}`, detail: { by: "Test Operator", slug: BUSINESS.slug } }]);
    const missing = await applyIntakeWrite(req({ action: "request_link", request: `start:${TRADE.id}`, slug: "nobody-here" }), GATE, deps());
    expect(location(missing)).toContain("triage=no_business");
    expect(audit).toHaveLength(1);
  });

  it("Close takes only a fixed reason; free text is refused and never reaches the ledger", async () => {
    const bad = await applyIntakeWrite(req({ action: "request_close", request: `interest:${INTEREST.file}`, reason: "call me at 555" }), GATE, deps());
    expect(location(bad)).toContain("triage=no_reason");
    expect(audit).toEqual([]);
    const ok = await applyIntakeWrite(req({ action: "request_close", request: `interest:${INTEREST.file}`, reason: "spam_or_test" }), GATE, deps());
    expect(location(ok)).toContain("triage=close");
    expect(audit[0]).toMatchObject({ action: "request.close", target: `interest:${INTEREST.file}`, detail: { by: "Test Operator", reason: "spam_or_test" } });
  });

  it("refuses a request that is not in its list, and a malformed key, writing nothing", async () => {
    expect(location(await applyIntakeWrite(req({ action: "request_research", request: "start:not-there" }), GATE, deps()))).toContain("triage=no_request");
    expect((await applyIntakeWrite(req({ action: "request_research", request: "lead:x" }), GATE, deps())).status).toBe(400);
    expect((await applyIntakeWrite(req({ action: "request_research", request: "start:../x" }), GATE, deps())).status).toBe(400);
    expect(audit).toEqual([]);
  });

  it("an Other business request: researched, linked and closed like any request, but Create refuses it with no_pack and writes nothing", async () => {
    const created = await applyIntakeWrite(req({ action: "create_prospect", request: OTHER.id }), GATE, deps());
    expect(location(created)).toBe("http://localhost:3000/ops/requests?create=no_pack");
    expect(store.size).toBe(1);
    expect(audit).toEqual([]);
    await applyIntakeWrite(req({ action: "request_research", request: `start:${OTHER.id}` }), GATE, deps());
    await applyIntakeWrite(req({ action: "request_close", request: `start:${OTHER.id}`, reason: "not_a_fit" }), GATE, deps());
    expect(audit.map((a) => a.action)).toEqual(["request.research", "request.close"]);
    expect(JSON.stringify(audit)).not.toContain("grooming");
  });

  it("a row that does not land is reported as not recorded, never as done", async () => {
    installOpsAccounts({
      ...inMemoryOpsAccounts(),
      appendAudit: async () => {
        throw new Error("down");
      },
    });
    const res = await applyIntakeWrite(req({ action: "request_research", request: `start:${TRADE.id}` }), GATE, deps());
    expect(location(res)).toContain("triage=not_recorded");
  });

  it("what the acts write is what the inbox reads back: research, link, close, reopen", async () => {
    const { accounts, ledger } = recordingLedger(inMemoryOpsAccounts(), (() => {
      let t = Date.parse("2026-11-16T15:00:00.000Z");
      return () => new Date((t += 60_000));
    })());
    installOpsAccounts(accounts);
    const key = `start:${TRADE.id}`;
    await applyIntakeWrite(req({ action: "request_research", request: key }), GATE, deps());
    await applyIntakeWrite(req({ action: "request_close", request: key, reason: "duplicate" }), GATE, deps());
    expect(triageByKey(await ledger.list({ actions: ["request.research", "request.close"], since: new Date(0) })).get(key)).toMatchObject({
      status: "closed",
      assignee: "Test Operator",
      closeReason: "duplicate",
    });
    await applyIntakeWrite(req({ action: "request_reopen", request: key }), GATE, deps());
    await applyIntakeWrite(req({ action: "request_link", request: key, slug: BUSINESS.slug }), GATE, deps());
    const state = triageByKey(await ledger.list({ actions: ["request.research", "request.close", "request.reopen", "request.link"], since: new Date(0) })).get(key);
    expect(state).toMatchObject({ status: "linked", slug: BUSINESS.slug, assignee: "Test Operator" });
    expect(state?.events.map((e) => e.action)).toEqual(["research", "close", "reopen", "link"]);
  });
});
